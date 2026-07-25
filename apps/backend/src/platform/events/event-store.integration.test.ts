import {
  UnsafeEventPayloadError,
  UnsafeEventTypeError,
} from "@sv-playbook/contracts/events";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../postgres/connection.js";
import { migrateToLatest } from "../postgres/migrator.js";
import {
  asEventDatabase,
  insertAppEvent,
  listAppEventsAfter,
  withMutationAndEvent,
} from "./event-store.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_events_store`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)("app event store (integration)", () => {
  let db: Database;

  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    db = createDatabase(FILE_URL!);
    const migrated = await migrateToLatest(db);
    expect(migrated.ok).toBe(true);

    // Scratch table owned by this test file: the "mutation" side of the
    // mutation+event atomicity proofs. Test fixture only, not shipped schema.
    await sql`CREATE TABLE ac1_mutations (id integer PRIMARY KEY)`.execute(db);
  });

  afterAll(async () => {
    await destroyDatabase(db);
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  beforeEach(async () => {
    await sql`DELETE FROM app_events`.execute(db);
    await sql`DELETE FROM ac1_mutations`.execute(db);
  });

  async function mutationCount(): Promise<number> {
    const result = await sql<{ c: number }>`
      SELECT count(*)::int AS c FROM ac1_mutations
    `.execute(db);
    return result.rows[0]?.c ?? -1;
  }

  it("commits mutation and event atomically", async () => {
    const eventDb = asEventDatabase(db);
    const mutationResult = await withMutationAndEvent(
      eventDb,
      {
        eventType: "task.status-changed",
        payload: { taskId: "task-1", status: "ready" },
      },
      async (trx) => {
        await sql`INSERT INTO ac1_mutations (id) VALUES (1)`.execute(trx);
        return "mutated";
      },
    );
    expect(mutationResult).toBe("mutated");
    expect(await mutationCount()).toBe(1);

    const events = await listAppEventsAfter(eventDb, 0, 10);
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe("task.status-changed");
    expect(events[0]?.payload).toEqual({ taskId: "task-1", status: "ready" });
  });

  it("PKG-022-AC1: event and mutation roll back together", async () => {
    const eventDb = asEventDatabase(db);
    await expect(
      withMutationAndEvent(
        eventDb,
        { eventType: "task.status-changed", payload: { taskId: "task-2" } },
        async (trx) => {
          await sql`INSERT INTO ac1_mutations (id) VALUES (1)`.execute(trx);
          throw new Error("mutation failed");
        },
      ),
    ).rejects.toThrow("mutation failed");

    expect(await mutationCount()).toBe(0);
    expect(await listAppEventsAfter(eventDb, 0, 10)).toEqual([]);
  });

  it("PKG-022-AC1: rolls back the mutation when the event insert fails", async () => {
    const eventDb = asEventDatabase(db);
    // The mutation commits a row; the event then fails (forbidden payload),
    // so the whole transaction must roll back, mutation included.
    await expect(
      withMutationAndEvent(
        eventDb,
        {
          eventType: "agent.transcript",
          payload: { nested: { rawTranscript: "full provider transcript" } },
        },
        async (trx) => {
          await sql`INSERT INTO ac1_mutations (id) VALUES (2)`.execute(trx);
        },
      ),
    ).rejects.toBeInstanceOf(UnsafeEventPayloadError);

    expect(await mutationCount()).toBe(0);
    expect(await listAppEventsAfter(eventDb, 0, 10)).toEqual([]);
  });

  it("PKG-022-AC5: direct inserts reject forbidden payload fields", async () => {
    const eventDb = asEventDatabase(db);
    await expect(
      insertAppEvent(eventDb, {
        eventType: "agent.session",
        payload: { capability: "signed-capability-token" },
      }),
    ).rejects.toBeInstanceOf(UnsafeEventPayloadError);
    expect(await listAppEventsAfter(eventDb, 0, 10)).toEqual([]);
  });

  it("PKG-022-D1: rejects an event type with control characters and rolls back the mutation", async () => {
    const eventDb = asEventDatabase(db);
    // The forged type would inject id:/event:/data: lines into the SSE
    // frame on the wire; the write path must refuse it before it persists.
    await expect(
      withMutationAndEvent(
        eventDb,
        {
          eventType: "task.status-changed\nid: 99999\nevent: forged\ndata: {}",
          payload: { taskId: "task-9" },
        },
        async (trx) => {
          await sql`INSERT INTO ac1_mutations (id) VALUES (3)`.execute(trx);
        },
      ),
    ).rejects.toBeInstanceOf(UnsafeEventTypeError);

    expect(await mutationCount()).toBe(0);
    expect(await listAppEventsAfter(eventDb, 0, 10)).toEqual([]);

    await expect(
      insertAppEvent(eventDb, { eventType: "a\rb", payload: {} }),
    ).rejects.toBeInstanceOf(UnsafeEventTypeError);
  });

  it("PKG-022-D2: direct concurrent inserts hold the writer lock (gapless)", async () => {
    const eventDb = asEventDatabase(db);
    // insertAppEvent is a public write path; using it concurrently must
    // keep the same commit-order == sequence-order invariant as the
    // transaction helper.
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        insertAppEvent(eventDb, {
          eventType: "job.progress",
          payload: { step: i },
        }),
      ),
    );
    const events = await listAppEventsAfter(eventDb, 0, 10);
    const sequences = events.map((e) => e.sequence).sort((a, b) => a - b);
    expect(sequences).toHaveLength(5);
    for (let i = 1; i < sequences.length; i++) {
      expect(sequences[i]).toBe(sequences[i - 1]! + 1);
    }
  });

  it("assigns gapless contiguous sequences under concurrent writers", async () => {
    const eventDb = asEventDatabase(db);
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        withMutationAndEvent(
          eventDb,
          { eventType: "job.progress", payload: { step: i } },
          async () => i,
        ),
      ),
    );
    const events = await listAppEventsAfter(eventDb, 0, 10);
    const sequences = events.map((e) => e.sequence).sort((a, b) => a - b);
    expect(sequences).toHaveLength(5);
    for (let i = 1; i < sequences.length; i++) {
      expect(sequences[i]).toBe(sequences[i - 1]! + 1);
    }
  });

  it("returns events after a cursor in ascending sequence order", async () => {
    const eventDb = asEventDatabase(db);
    const first = await insertAppEvent(eventDb, {
      eventType: "a",
      payload: { n: 1 },
    });
    await insertAppEvent(eventDb, { eventType: "b", payload: { n: 2 } });
    const third = await insertAppEvent(eventDb, {
      eventType: "c",
      payload: { n: 3 },
    });
    const after = await listAppEventsAfter(eventDb, first.sequence, 10);
    expect(after.map((e) => e.sequence)).toEqual([
      first.sequence + 1,
      third.sequence,
    ]);
  });
});
