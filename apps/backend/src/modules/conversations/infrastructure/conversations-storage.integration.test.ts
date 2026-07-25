import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";

// Storage invariants of migration 050_conversations (PKG-102), proven against
// real Postgres: the provenance CHECK closes kind attribution, client message
// IDs and positions are unique per conversation, history is append-only, and
// context_sources is a real array (no JSONB-hidden rules, contract §6/§21).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_conversations_storage`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

describe.runIf(FILE_URL)(
  "conversations storage invariants (integration)",
  () => {
    let db: Database;

    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();

      db = createDatabase(FILE_URL!);
      const result = await migrateToLatest(db);
      expect(result.ok).toBe(true);

      // Seed the FK targets directly: this test proves STORAGE invariants, not
      // use cases (the use-case path is covered by the plugin integration
      // test). One project, one conversation. The active-intent FK is
      // DEFERRED, so the project and its intent v1 must land in ONE
      // transaction (enforced at commit).
      await db.transaction().execute(async (trx) => {
        await sql`
        INSERT INTO projects (id, name, created_at, active_intent_version)
        VALUES (${PROJECT_ID}, 'storage', now(), 1)
      `.execute(trx);
        await sql`
        INSERT INTO intent_versions
          (project_id, version, parent_version, author_session_id, digest, reason, payload, created_at)
        VALUES (${PROJECT_ID}, 1, NULL, ${SESSION_ID}, ${"a".repeat(64)}, 'seed', '{}', now())
      `.execute(trx);
        await sql`
        INSERT INTO conversations (id, project_id, title, created_by_session_id, created_at)
        VALUES (${CONVERSATION_ID}, ${PROJECT_ID}, 'storage thread', ${SESSION_ID}, now())
      `.execute(trx);
      });
    });

    afterAll(async () => {
      await destroyDatabase(db);
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    function messageInsert(values: {
      position: number;
      kind: string;
      authorSessionId?: string | null;
      agentRole?: string | null;
      toolName?: string | null;
      toolCallId?: string | null;
      clientMessageId?: string | null;
      content?: string;
      contextDigest?: string | null;
      contextSources?: string;
    }) {
      return sql`
      INSERT INTO conversation_messages
        (conversation_id, position, id, kind, author_session_id, agent_role,
         agent_attempt_id, tool_name, tool_call_id, client_message_id,
         content, context_digest, context_sources, created_at)
      VALUES (
        ${CONVERSATION_ID}, ${values.position}, gen_random_uuid(), ${values.kind},
        ${values.authorSessionId ?? null}, ${values.agentRole ?? null}, NULL,
        ${values.toolName ?? null}, ${values.toolCallId ?? null},
        ${values.clientMessageId ?? null}, ${values.content ?? "text"},
        ${values.contextDigest ?? null},
        ${values.contextSources ?? "[]"}::jsonb, now()
      )
    `.execute(db);
    }

    it("accepts a well-formed human message", async () => {
      await messageInsert({
        position: 1,
        kind: "human",
        authorSessionId: SESSION_ID,
        clientMessageId: "m1",
      });
      const rows = await sql<{ kind: string }>`
      SELECT kind FROM conversation_messages WHERE conversation_id = ${CONVERSATION_ID}
    `.execute(db);
      expect(rows.rows).toHaveLength(1);
    });

    it("rejects provenance that contradicts the kind (AC4, mechanical)", async () => {
      // A "human" row without a human session.
      await expect(
        messageInsert({ position: 2, kind: "human" }),
      ).rejects.toThrow();
      // An "agent" row carrying a human session.
      await expect(
        messageInsert({
          position: 2,
          kind: "agent",
          agentRole: "planner",
          authorSessionId: SESSION_ID,
        }),
      ).rejects.toThrow();
      // A "tool" row without tool identity.
      await expect(
        messageInsert({ position: 2, kind: "tool", toolName: "bash" }),
      ).rejects.toThrow();
      // An unknown kind.
      await expect(
        messageInsert({
          position: 2,
          kind: "system",
          authorSessionId: SESSION_ID,
        }),
      ).rejects.toThrow();
    });

    it("enforces unique (conversation_id, client_message_id) and unique position", async () => {
      await expect(
        messageInsert({
          position: 2,
          kind: "human",
          authorSessionId: SESSION_ID,
          clientMessageId: "m1",
        }),
      ).rejects.toThrow();
      await expect(
        messageInsert({
          position: 1,
          kind: "human",
          authorSessionId: SESSION_ID,
          clientMessageId: "other",
        }),
      ).rejects.toThrow();
    });

    it("enforces the FK to conversations and projects", async () => {
      await expect(
        sql`
        INSERT INTO conversations (id, project_id, title, created_by_session_id, created_at)
        VALUES (gen_random_uuid(), gen_random_uuid(), 'orphan', ${SESSION_ID}, now())
      `.execute(db),
      ).rejects.toThrow();
      await expect(
        sql`
        INSERT INTO conversation_messages
          (conversation_id, position, id, kind, author_session_id, content, context_sources, created_at)
        VALUES (gen_random_uuid(), 1, gen_random_uuid(), 'human', ${SESSION_ID}, 'x', '[]'::jsonb, now())
      `.execute(db),
      ).rejects.toThrow();
    });

    it("rejects empty content/title and malformed context fields", async () => {
      await expect(
        messageInsert({
          position: 2,
          kind: "human",
          authorSessionId: SESSION_ID,
          content: "",
        }),
      ).rejects.toThrow();
      await expect(
        messageInsert({
          position: 2,
          kind: "human",
          authorSessionId: SESSION_ID,
          contextDigest: "not-a-digest",
        }),
      ).rejects.toThrow();
      await expect(
        messageInsert({
          position: 2,
          kind: "human",
          authorSessionId: SESSION_ID,
          contextSources: '{"kind":"project"}',
        }),
      ).rejects.toThrow();
      await expect(
        sql`
        INSERT INTO conversations (id, project_id, title, created_by_session_id, created_at)
        VALUES (gen_random_uuid(), ${PROJECT_ID}, '', ${SESSION_ID}, now())
      `.execute(db),
      ).rejects.toThrow();
    });

    it("history is append-only: UPDATE and DELETE are rejected", async () => {
      await expect(
        sql`
        UPDATE conversation_messages SET content = 'rewritten'
        WHERE conversation_id = ${CONVERSATION_ID}
      `.execute(db),
      ).rejects.toThrow(/append-only/);
      await expect(
        sql`
        DELETE FROM conversation_messages
        WHERE conversation_id = ${CONVERSATION_ID}
      `.execute(db),
      ).rejects.toThrow(/append-only/);
    });
  },
);
