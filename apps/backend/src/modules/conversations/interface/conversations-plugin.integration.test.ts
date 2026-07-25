import {
  conversationMessageSchema,
  listMessagesResponseSchema,
  type ConversationMessage,
} from "@sv-playbook/contracts/conversations";
import Fastify, { type FastifyInstance } from "fastify";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import {
  createIdentityService,
  createPostgresIdentityRepository,
  SESSION_COOKIE_NAME,
  type IdentityService,
} from "../../identity/index.js";
import { createProjectsService } from "../../projects/application/projects-service.js";
import { createPostgresMutationRunner as createProjectsMutationRunner } from "../../projects/infrastructure/postgres-mutation-runner.js";
import { createPostgresProjectsRepository } from "../../projects/infrastructure/postgres-projects-repository.js";
import { createConversationsService } from "../application/conversations-service.js";
import { createPostgresConversationsRepository } from "../infrastructure/postgres-conversations-repository.js";
import { createPostgresMutationRunner } from "../infrastructure/postgres-mutation-runner.js";
import { createConversationsPlugin } from "./conversations-plugin.js";

// Conversations plugin against real Postgres (PKG-102): the AC evidence that
// scoping, idempotent append, exact pagination order, closed provenance and
// the safety schema hold end to end with durable storage and the real event
// stream (AC1/AC2/AC3/AC4/AC5).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_conversations_plugin`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

// One bootstrap token per test: a consumed one-use token is never
// resurrected, and all tests share this file's database (same pattern as
// the projects plugin integration test).
const TOKEN_AC1A = "bootstrap-token-conv-ac1a-enough-entropy-0123456";
const TOKEN_AC1B = "bootstrap-token-conv-ac1b-enough-entropy-0123456";
const TOKEN_AC2 = "bootstrap-token-conv-ac2-enough-entropy-01234567";
const TOKEN_AC3 = "bootstrap-token-conv-ac3-enough-entropy-01234567";
const TOKEN_AC4 = "bootstrap-token-conv-ac4-enough-entropy-01234567";
const TOKEN_AC5 = "bootstrap-token-conv-ac5-enough-entropy-01234567";
const ALLOWED_ORIGIN = "http://localhost:18080";
const INTENT_V1 = { goal: "Ship conversations", context: "PKG-102" };

interface Harness {
  app: FastifyInstance;
  identity: IdentityService;
  sessionId: string;
  cookie: string;
}

async function createHarness(
  db: Database,
  bootstrapToken: string,
  options: { redeem?: boolean } = {},
): Promise<Harness> {
  const identity = createIdentityService({
    repository: createPostgresIdentityRepository(db),
    now: () => new Date(),
    sessionTtlMs: 3_600_000,
  });
  await identity.provisionBootstrapToken(bootstrapToken);
  let sessionId = "";
  let cookie = "";
  if (options.redeem !== false) {
    const redeemed = await identity.redeemBootstrapToken(bootstrapToken);
    if (!redeemed.ok) throw new Error("bootstrap redemption failed");
    sessionId = redeemed.session.id;
    cookie = `${SESSION_COOKIE_NAME}=${redeemed.sessionToken}`;
  }
  const service = createConversationsService({
    repository: createPostgresConversationsRepository(db),
    runner: createPostgresMutationRunner(db),
  });
  const app = Fastify({ logger: false });
  await app.register(
    createConversationsPlugin({
      service,
      authorizer: identity,
      allowedOrigins: [ALLOWED_ORIGIN],
    }),
  );
  return { app, identity, sessionId, cookie };
}

// Projects are owned by the projects module (PKG-021): the test seeds the FK
// target through the projects application service, never through SQL.
async function seedProject(
  db: Database,
  authorSessionId: string,
  name: string,
): Promise<string> {
  const projects = createProjectsService({
    repository: createPostgresProjectsRepository(db),
    runner: createProjectsMutationRunner(db),
  });
  const created = await projects.createProject({
    name,
    intent: INTENT_V1,
    authorSessionId,
  });
  return created.project.id;
}

async function createConversation(
  app: FastifyInstance,
  cookie: string,
  projectId: string,
  title: string,
): Promise<string> {
  const created = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/conversations`,
    headers: { cookie, origin: ALLOWED_ORIGIN },
    payload: { title },
  });
  expect(created.statusCode).toBe(201);
  return (created.json() as { conversation: { id: string } }).conversation.id;
}

describe.runIf(FILE_URL)(
  "conversations plugin against real Postgres (integration)",
  () => {
    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();

      const db = createDatabase(FILE_URL!);
      const result = await migrateToLatest(db);
      await destroyDatabase(db);
      expect(result.ok).toBe(true);
    });

    afterAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    it("PKG-102-AC1: create persists the conversation scoped to project + session, with its event", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, sessionId, cookie } = await createHarness(db, TOKEN_AC1A);
      try {
        const projectId = await seedProject(db, sessionId, "conv-ac1");
        const conversationId = await createConversation(
          app,
          cookie,
          projectId,
          "sprint direction",
        );

        const rows = await sql<{
          project_id: string;
          created_by_session_id: string;
        }>`
          SELECT project_id, created_by_session_id FROM conversations
          WHERE id = ${conversationId}
        `.execute(db);
        expect(rows.rows[0]).toEqual({
          project_id: projectId,
          created_by_session_id: sessionId,
        });

        const events = await sql<{ payload: Record<string, unknown> }>`
          SELECT payload FROM app_events WHERE event_type = 'ConversationCreated'
        `.execute(db);
        expect(events.rows).toHaveLength(1);
        expect(events.rows[0]!.payload["conversationId"]).toBe(conversationId);
        expect(events.rows[0]!.payload["projectId"]).toBe(projectId);

        // Creating under a project that does not exist: 404, nothing stored.
        const missing = await app.inject({
          method: "POST",
          url: `/api/projects/99999999-9999-4999-8999-999999999999/conversations`,
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { title: "orphan" },
        });
        expect(missing.statusCode).toBe(404);
        const count = await sql<{ n: number }>`
          SELECT count(*)::int AS n FROM conversations
        `.execute(db);
        expect(count.rows[0]!.n).toBe(1);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-102-AC1: no session -> 401 problem+json; foreign project path -> 404", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, sessionId, cookie } = await createHarness(db, TOKEN_AC1B);
      try {
        const projectId = await seedProject(db, sessionId, "conv-ac1b");
        const otherProjectId = await seedProject(db, sessionId, "conv-ac1c");
        const conversationId = await createConversation(
          app,
          cookie,
          projectId,
          "private thread",
        );

        const anonymous = await app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
        });
        expect(anonymous.statusCode).toBe(401);
        expect(anonymous.headers["content-type"]).toContain(
          "application/problem+json",
        );

        // The conversation exists, but not under the other project: 404,
        // indistinguishable from "does not exist" (no existence leak).
        const foreign = await app.inject({
          method: "GET",
          url: `/api/projects/${otherProjectId}/conversations/${conversationId}`,
          headers: { cookie },
        });
        expect(foreign.statusCode).toBe(404);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-102-AC2: append is idempotent by client message ID across HTTP retries", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, sessionId, cookie } = await createHarness(db, TOKEN_AC2);
      try {
        const projectId = await seedProject(db, sessionId, "conv-ac2");
        const conversationId = await createConversation(
          app,
          cookie,
          projectId,
          "retry thread",
        );

        const payload = { clientMessageId: "net-retry-1", content: "hola" };
        const first = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload,
        });
        expect(first.statusCode).toBe(201);
        // The client never saw the 201 (network cut) and retries verbatim.
        const replay = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload,
        });
        expect(replay.statusCode).toBe(200);
        const firstBody = first.json() as {
          message: { id: string; position: number };
        };
        const replayBody = replay.json() as {
          message: { id: string; position: number };
          deduplicated: boolean;
        };
        expect(replayBody.deduplicated).toBe(true);
        expect(replayBody.message.id).toBe(firstBody.message.id);

        const counts = await sql<{ messages: number; events: number }>`
          SELECT
            (SELECT count(*)::int FROM conversation_messages
             WHERE conversation_id = ${conversationId}) AS messages,
            (SELECT count(*)::int FROM app_events
             WHERE event_type = 'MessageAppended') AS events
        `.execute(db);
        expect(counts.rows[0]).toEqual({ messages: 1, events: 1 });

        // Same client ID, different content: 409, original preserved.
        const conflict = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { clientMessageId: "net-retry-1", content: "changed" },
        });
        expect(conflict.statusCode).toBe(409);
        const stored = await sql<{ content: string }>`
          SELECT content FROM conversation_messages
          WHERE conversation_id = ${conversationId}
        `.execute(db);
        expect(stored.rows.map((row) => row.content)).toEqual(["hola"]);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-102-AC3: pagination rebuilds the exact order, even across a backend restart", async () => {
      const db1 = createDatabase(FILE_URL!);
      const harness1 = await createHarness(db1, TOKEN_AC3);
      let projectId: string = "";
      let conversationId: string = "";
      const cookie = harness1.cookie;
      try {
        projectId = await seedProject(db1, harness1.sessionId, "conv-ac3");
        conversationId = await createConversation(
          harness1.app,
          cookie,
          projectId,
          "long thread",
        );
        for (let index = 1; index <= 7; index += 1) {
          const appended = await harness1.app.inject({
            method: "POST",
            url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
            headers: { cookie, origin: ALLOWED_ORIGIN },
            payload: { clientMessageId: `c${index}`, content: `msg ${index}` },
          });
          expect(appended.statusCode).toBe(201);
        }

        // First page on the first "process".
        const page1 = await harness1.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages?limit=3`,
          headers: { cookie },
        });
        expect(page1.statusCode).toBe(200);
        const body1 = listMessagesResponseSchema.parse(page1.json());
        expect(body1.messages.map((m) => m.position)).toEqual([1, 2, 3]);
        expect(body1.nextCursor).toBe(3);
        expect(body1.hasMore).toBe(true);
      } finally {
        await harness1.app.close();
        await destroyDatabase(db1);
      }

      // Restart: new pool, new Fastify instance, same database. Pagination
      // resumes from the cursor and rebuilds the exact order.
      const db2 = createDatabase(FILE_URL!);
      // No re-redeem: the one-use token was consumed before the restart; the
      // durable session cookie from the first "process" is the credential.
      const harness2 = await createHarness(db2, TOKEN_AC3, { redeem: false });
      try {
        const collected: ConversationMessage[] = [];
        let cursor: number | undefined = 3;
        for (;;) {
          const page = await harness2.app.inject({
            method: "GET",
            url: `/api/projects/${projectId}/conversations/${conversationId}/messages?cursor=${cursor}&limit=3`,
            headers: { cookie },
          });
          expect(page.statusCode).toBe(200);
          const body = listMessagesResponseSchema.parse(page.json());
          collected.push(...body.messages);
          if (!body.hasMore) break;
          expect(body.nextCursor).not.toBeNull();
          cursor = body.nextCursor!;
        }
        expect(collected.map((m) => m.position)).toEqual([4, 5, 6, 7]);

        // A full replay from the start yields the exact same sequence the
        // appends produced — positions gapless, contents in order.
        const full = await harness2.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages?limit=100`,
          headers: { cookie },
        });
        const fullBody = listMessagesResponseSchema.parse(full.json());
        expect(fullBody.messages.map((m) => m.position)).toEqual([
          1, 2, 3, 4, 5, 6, 7,
        ]);
        expect(fullBody.messages.map((m) => m.content)).toEqual(
          [1, 2, 3, 4, 5, 6, 7].map((n) => `msg ${n}`),
        );
        for (const message of fullBody.messages) {
          expect(() => conversationMessageSchema.parse(message)).not.toThrow();
        }
      } finally {
        await harness2.app.close();
        await destroyDatabase(db2);
      }
    });

    it("PKG-102-AC4: agent/tool turns persist their own provenance and context digest", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, sessionId, cookie } = await createHarness(db, TOKEN_AC4);
      try {
        const projectId = await seedProject(db, sessionId, "conv-ac4");
        const service = createConversationsService({
          repository: createPostgresConversationsRepository(db),
          runner: createPostgresMutationRunner(db),
        });
        const conversationId = await createConversation(
          app,
          cookie,
          projectId,
          "agent thread",
        );

        // The human turn over HTTP.
        const humanAppend = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { clientMessageId: "h1", content: "dale" },
        });
        expect(humanAppend.statusCode).toBe(201);
        // Agent + tool turns through the service ports (the PKG-103/109 path:
        // no HTTP route accepts agent/tool provenance).
        const agent = await service.appendAgentMessage({
          projectId,
          conversationId,
          agentRole: "human-interface",
          content: "propuesta de plan",
          contextDigest: "b".repeat(64),
          contextSources: [
            { kind: "project", ref: projectId },
            { kind: "intent", ref: "1" },
          ],
        });
        expect(agent.ok).toBe(true);
        const tool = await service.appendToolMessage({
          projectId,
          conversationId,
          toolName: "bash",
          toolCallId: "call-42",
          content: "exit=0",
        });
        expect(tool.ok).toBe(true);

        const thread = await app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
          headers: { cookie },
        });
        const body = listMessagesResponseSchema.parse(thread.json());
        expect(body.messages.map((m) => m.kind)).toEqual([
          "human",
          "agent",
          "tool",
        ]);
        const [human, agentMsg, toolMsg] = body.messages;
        expect(human).toMatchObject({
          kind: "human",
          authorSessionId: sessionId,
        });
        expect(agentMsg).toMatchObject({
          kind: "agent",
          agentRole: "human-interface",
          contextDigest: "b".repeat(64),
          contextSources: [
            { kind: "project", ref: projectId },
            { kind: "intent", ref: "1" },
          ],
        });
        expect(toolMsg).toMatchObject({
          kind: "tool",
          toolName: "bash",
          toolCallId: "call-42",
        });
        // The mechanical AC4 claim: neither the agent nor the tool turn
        // carries the human session, on the wire or in storage.
        expect("authorSessionId" in agentMsg!).toBe(false);
        expect("authorSessionId" in toolMsg!).toBe(false);
        const stored = await sql<{ author_session_id: string | null }>`
          SELECT author_session_id FROM conversation_messages
          WHERE conversation_id = ${conversationId} ORDER BY position ASC
        `.execute(db);
        expect(stored.rows.map((row) => row.author_session_id)).toEqual([
          sessionId,
          null,
          null,
        ]);

        // Events for the agent/tool turns carry kind provenance, no content.
        // Scoped to THIS conversation: earlier tests in this file share the
        // database and append their own MessageAppended events.
        const events = await sql<{ payload: Record<string, unknown> }>`
          SELECT payload FROM app_events
          WHERE event_type = 'MessageAppended'
            AND payload->>'conversationId' = ${conversationId}
          ORDER BY sequence ASC
        `.execute(db);
        expect(events.rows.map((row) => row.payload["kind"])).toEqual([
          "human",
          "agent",
          "tool",
        ]);
        for (const row of events.rows) {
          expect("content" in row.payload).toBe(false);
        }
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-102-AC5: chain-of-thought/raw secret fields are rejected; nothing is stored", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, sessionId, cookie } = await createHarness(db, TOKEN_AC5);
      try {
        const projectId = await seedProject(db, sessionId, "conv-ac5");
        const conversationId = await createConversation(
          app,
          cookie,
          projectId,
          "guarded thread",
        );

        for (const extra of [
          { chainOfThought: "hidden reasoning" },
          { reasoning: "hidden reasoning" },
          { rawTranscript: "full provider dump" },
          { transcript: "full provider dump" },
          { secret: "sk-live" },
          { apiKey: "sk-live" },
        ]) {
          const response = await app.inject({
            method: "POST",
            url: `/api/projects/${projectId}/conversations/${conversationId}/messages`,
            headers: { cookie, origin: ALLOWED_ORIGIN },
            payload: { clientMessageId: "x", content: "visible", ...extra },
          });
          expect(response.statusCode).toBe(422);
          expect(response.headers["content-type"]).toContain(
            "application/problem+json",
          );
        }
        const count = await sql<{ n: number }>`
          SELECT count(*)::int AS n FROM conversation_messages
          WHERE conversation_id = ${conversationId}
        `.execute(db);
        expect(count.rows[0]!.n).toBe(0);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });
  },
);
