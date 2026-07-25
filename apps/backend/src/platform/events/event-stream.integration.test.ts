import {
  appEventSchema,
  EVENTS_PROBLEM_TYPES,
  type AppEvent,
} from "@sv-playbook/contracts/events";
import { problemDetailsSchema } from "@sv-playbook/contracts/health";
import { sql } from "kysely";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../postgres/connection.js";
import { migrateToLatest } from "../postgres/migrator.js";
import type { HumanSessionAuthorizer } from "./authorizer.js";
import { asEventDatabase, insertAppEvent } from "./event-store.js";
import { registerEventStreamRoutes } from "./event-stream-plugin.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_events_stream`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

// Fake authorizers (PKG-022 owns the port; PKG-029 wires the real PKG-020
// session authorizer).
const allowAll: HumanSessionAuthorizer = {
  authorizeSession: async () => ({ authorized: true, sessionId: "fake-1" }),
};
const denyAll: HumanSessionAuthorizer = {
  authorizeSession: async () => ({ authorized: false }),
};

async function startServer(
  db: Database,
  authorizer: HumanSessionAuthorizer,
): Promise<{ app: FastifyInstance; baseUrl: string }> {
  const app = Fastify({ logger: false });
  registerEventStreamRoutes(app, {
    db: asEventDatabase(db),
    authorizer,
    pollIntervalMs: 25,
    keepaliveMs: 60,
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("server did not bind a port");
  }
  return { app, baseUrl: `http://127.0.0.1:${address.port}` };
}

// Reads up to `count` SSE events from a streaming response body; returns
// early once at least one event arrived and no further PRODUCT event shows
// up for `settleMs` (keepalive comments do not reset that clock).
async function readSseEvents(
  body: ReadableStream<Uint8Array>,
  count: number,
  settleMs = 600,
): Promise<AppEvent[]> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const events: AppEvent[] = [];
  let buffer = "";
  let lastEventAt = 0;
  const deadline = Date.now() + 4000;
  try {
    while (events.length < count && Date.now() < deadline) {
      if (events.length > 0 && Date.now() - lastEventAt >= settleMs) break;
      const result = await Promise.race([
        reader.read(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 200)),
      ]);
      if (result === null) continue;
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n");
        if (data.length > 0) {
          events.push(appEventSchema.parse(JSON.parse(data)));
          lastEventAt = Date.now();
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

describe.runIf(FILE_URL)("GET /api/events (integration)", () => {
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
  });

  it("PKG-022-AC2: reconnect from sequence N delivers N+1 exactly once", async () => {
    const eventDb = asEventDatabase(db);
    const e1 = await insertAppEvent(eventDb, {
      eventType: "task.status-changed",
      payload: { taskId: "t-1", status: "ready" },
    });
    const e2 = await insertAppEvent(eventDb, {
      eventType: "task.status-changed",
      payload: { taskId: "t-1", status: "running" },
    });
    const e3 = await insertAppEvent(eventDb, {
      eventType: "task.status-changed",
      payload: { taskId: "t-1", status: "review" },
    });

    const { app, baseUrl } = await startServer(db, allowAll);
    try {
      const first = await fetch(`${baseUrl}/api/events`, {
        headers: { "Last-Event-ID": String(e1.sequence) },
      });
      expect(first.status).toBe(200);
      expect(first.headers.get("content-type")).toContain("text/event-stream");
      // Ask for one more than expected: the stream must NOT replay anything
      // beyond e2..e3, proving exactly-once from the cursor.
      const batch1 = await readSseEvents(first.body!, 3);
      expect(batch1.map((e) => e.sequence)).toEqual([e2.sequence, e3.sequence]);

      const e4 = await insertAppEvent(eventDb, {
        eventType: "task.status-changed",
        payload: { taskId: "t-1", status: "integrated" },
      });
      const second = await fetch(`${baseUrl}/api/events`, {
        headers: { "Last-Event-ID": String(e3.sequence) },
      });
      expect(second.status).toBe(200);
      const batch2 = await readSseEvents(second.body!, 2);
      expect(batch2.map((e) => e.sequence)).toEqual([e4.sequence]);
    } finally {
      await app.close();
    }
  });

  it("PKG-022-AC3: an event committed during catch-up is not lost", async () => {
    const eventDb = asEventDatabase(db);
    const e1 = await insertAppEvent(eventDb, {
      eventType: "a",
      payload: { n: 1 },
    });
    const e2 = await insertAppEvent(eventDb, {
      eventType: "b",
      payload: { n: 2 },
    });

    const { app, baseUrl } = await startServer(db, allowAll);
    try {
      const response = await fetch(`${baseUrl}/api/events`);
      expect(response.status).toBe(200);
      // Commit a third event while the stream is open; the catch-up read may
      // already be in flight. The transition to live delivery must not lose
      // it nor deliver anything twice.
      const e3 = await insertAppEvent(eventDb, {
        eventType: "c",
        payload: { n: 3 },
      });
      const events = await readSseEvents(response.body!, 4);
      expect(events.map((e) => e.sequence)).toEqual([
        e1.sequence,
        e2.sequence,
        e3.sequence,
      ]);
    } finally {
      await app.close();
    }
  });

  it("keepalive is a comment, never a product event", async () => {
    const { app, baseUrl } = await startServer(db, allowAll);
    try {
      const response = await fetch(`${baseUrl}/api/events`);
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let raw = "";
      const deadline = Date.now() + 1000;
      while (!raw.includes(": keepalive") && Date.now() < deadline) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => {});
      expect(raw).toContain(": keepalive");
      expect(raw).not.toContain("data:");
    } finally {
      await app.close();
    }
  });

  it("PKG-022-AC6: an unauthorized connection fails (fake authorizer)", async () => {
    const { app, baseUrl } = await startServer(db, denyAll);
    try {
      const response = await fetch(`${baseUrl}/api/events`);
      expect(response.status).toBe(401);
      expect(response.headers.get("content-type")).toContain(
        "application/problem+json",
      );
      const body = problemDetailsSchema.parse(await response.json());
      expect(body.type).toBe(EVENTS_PROBLEM_TYPES.unauthorized);
    } finally {
      await app.close();
    }
  });

  it("rejects a malformed Last-Event-ID with a 422 problem", async () => {
    const { app, baseUrl } = await startServer(db, allowAll);
    try {
      const response = await fetch(`${baseUrl}/api/events`, {
        headers: { "Last-Event-ID": "not-a-number" },
      });
      expect(response.status).toBe(422);
      const body = problemDetailsSchema.parse(await response.json());
      expect(body.type).toBe(EVENTS_PROBLEM_TYPES.invalidCursor);
    } finally {
      await app.close();
    }
  });
});
