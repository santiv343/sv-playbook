import {
  confirmHumanProposalResponseSchema,
  humanProposalDetailResponseSchema,
  listHumanProposalsResponseSchema,
  rejectHumanProposalResponseSchema,
} from "@sv-playbook/contracts/authority";
import { listOperationsResponseSchema } from "@sv-playbook/contracts/operations";
import Fastify, { type FastifyInstance } from "fastify";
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
} from "../../identity/index.js";
import { createPostgresMutationRunner } from "../../projects/infrastructure/postgres-mutation-runner.js";
import { createPostgresProjectsRepository } from "../../projects/infrastructure/postgres-projects-repository.js";
import { createProjectsService } from "../../projects/application/projects-service.js";
import {
  createAuthorityService,
  type AuthorityService,
  type OperationPrincipal,
} from "../application/authority-service.js";
import { createInitialOperationDefinitions } from "../application/initial-operations.js";
import { createOperationRegistry } from "../application/operation-registry.js";
import { createProjectOperationHandlers } from "../application/project-operation-handlers.js";
import { createPostgresAuthorityRepository } from "../infrastructure/postgres-authority-repository.js";
import { createPostgresAuthorityRunner } from "../infrastructure/postgres-authority-runner.js";
import { createAuthorityPlugin } from "./authority-plugin.js";

// Authority plugin against real Postgres (PKG-100): the AC evidence for the
// human proposal journey — agent proposes, human confirms the exact digest,
// the operation executes exactly once and the receipt links both
// authorships (AC2/AC3/AC4/AC5), plus the registry projection over HTTP
// (AC1 cross-transport stability).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_authority_http`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const BOOTSTRAP_TOKEN = "bootstrap-token-authority-plugin-entropy-0123456";
const ALLOWED_ORIGIN = "http://localhost:18080";

interface BuiltApp {
  app: FastifyInstance;
  authority: AuthorityService;
  cookie: string;
  sessionId: string;
  projectId: string;
}

async function createSession(
  db: Database,
): Promise<{ cookie: string; sessionId: string }> {
  const identity = createIdentityService({
    repository: createPostgresIdentityRepository(db),
    now: () => new Date(),
    sessionTtlMs: 3_600_000,
  });
  await identity.provisionBootstrapToken(BOOTSTRAP_TOKEN);
  const redeemed = await identity.redeemBootstrapToken(BOOTSTRAP_TOKEN);
  if (!redeemed.ok) {
    throw new Error("bootstrap redemption failed in test setup");
  }
  return {
    cookie: `${SESSION_COOKIE_NAME}=${redeemed.sessionToken}`,
    sessionId: redeemed.session.id,
  };
}

describe.runIf(FILE_URL)(
  "authority plugin against real Postgres (PKG-100)",
  () => {
    let db: Database;
    let built: BuiltApp;

    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();
      db = createDatabase(FILE_URL!);
      await migrateToLatest(db);

      const { cookie, sessionId } = await createSession(db);
      const projectsRepository = createPostgresProjectsRepository(db);
      const projects = createProjectsService({
        repository: projectsRepository,
        runner: createPostgresMutationRunner(db),
      });
      const registry = createOperationRegistry(
        createInitialOperationDefinitions(),
      );
      const authority = createAuthorityService({
        repository: createPostgresAuthorityRepository(db),
        runner: createPostgresAuthorityRunner(db),
        registry,
        handlers: createProjectOperationHandlers({
          repository: projectsRepository,
        }),
      });
      const identity = createIdentityService({
        repository: createPostgresIdentityRepository(db),
        now: () => new Date(),
        sessionTtlMs: 3_600_000,
      });
      const app = Fastify({ logger: false });
      await app.register(
        createAuthorityPlugin({
          service: authority,
          registry,
          authorizer: identity,
          allowedOrigins: [ALLOWED_ORIGIN],
        }),
      );
      await app.ready();

      const created = await projects.createProject({
        name: "authority-http",
        intent: { goal: "v1 goal" },
        authorSessionId: sessionId,
      });
      built = {
        app,
        authority,
        cookie,
        sessionId,
        projectId: created.project.id,
      };
    });

    afterAll(async () => {
      await built.app.close();
      await destroyDatabase(db);
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    async function createGrantAndPropose(input: {
      expectedVersion: number;
      goal: string;
    }) {
      const grant = await built.authority.createGrant({
        humanSessionId: built.sessionId,
        projectId: built.projectId,
        conversationId: "44444444-4444-4444-8444-444444444444",
        role: "planner",
        operationIds: ["projects.intent.amend"],
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      if (!grant.ok) throw new Error("grant setup failed");
      const principal: OperationPrincipal = {
        kind: "agent",
        role: "planner",
        projectId: built.projectId,
        conversationId: "44444444-4444-4444-8444-444444444444",
        grantId: grant.grant.id,
      };
      const proposed = await built.authority.executeOperation({
        principal,
        operationId: "projects.intent.amend",
        input: {
          projectId: built.projectId,
          expectedVersion: input.expectedVersion,
          payload: { goal: input.goal },
          reason: "agent proposal",
        },
      });
      if (!proposed.ok || proposed.kind !== "proposal-created") {
        throw new Error("proposal setup failed");
      }
      return { grant: grant.grant, proposal: proposed.proposal };
    }

    it("requires a live session on every route", async () => {
      const routes: Array<{ method: "GET" | "POST"; url: string }> = [
        { method: "GET", url: "/api/operations" },
        { method: "GET", url: "/api/human-proposals" },
        {
          method: "GET",
          url: "/api/human-proposals/55555555-5555-4555-8555-555555555555",
        },
        {
          method: "POST",
          url: "/api/human-proposals/55555555-5555-4555-8555-555555555555/confirm",
        },
        {
          method: "POST",
          url: "/api/human-proposals/55555555-5555-4555-8555-555555555555/reject",
        },
      ];
      for (const route of routes) {
        const res =
          route.method === "POST"
            ? await built.app.inject({
                method: route.method,
                url: route.url,
                payload: {},
              })
            : await built.app.inject({ method: route.method, url: route.url });
        expect(res.statusCode).toBe(401);
        expect(res.headers["content-type"]).toContain(
          "application/problem+json",
        );
      }
    });

    it("PKG-100-AC1: GET /api/operations serves the registry projection verbatim", async () => {
      const res = await built.app.inject({
        method: "GET",
        url: "/api/operations",
        headers: { cookie: built.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = listOperationsResponseSchema.parse(res.json());
      expect(body.operations.map((o) => o.id)).toEqual([
        "projects.intent.amend",
        "projects.intent.get",
        "projects.list",
        "projects.resume",
      ]);
      // Cross-transport stability: the HTTP projection equals the registry
      // projection — no second policy declaration.
      const registry = createOperationRegistry(
        createInitialOperationDefinitions(),
      );
      expect(JSON.stringify(body.operations)).toBe(
        JSON.stringify(registry.describeAll()),
      );
    });

    it("PKG-100-AC2/AC3: agent proposes, human confirms the exact digest, one execution, both authorships", async () => {
      const { proposal } = await createGrantAndPropose({
        expectedVersion: 1,
        goal: "confirmed via proposal",
      });

      // The proposal is listed and detailed with payload/digest/version/diff inputs.
      const listed = await built.app.inject({
        method: "GET",
        url: "/api/human-proposals?status=pending",
        headers: { cookie: built.cookie },
      });
      expect(listed.statusCode).toBe(200);
      const listBody = listHumanProposalsResponseSchema.parse(listed.json());
      expect(listBody.proposals.map((p) => p.id)).toContain(proposal.id);

      const detail = await built.app.inject({
        method: "GET",
        url: `/api/human-proposals/${proposal.id}`,
        headers: { cookie: built.cookie },
      });
      expect(detail.statusCode).toBe(200);
      const detailBody = humanProposalDetailResponseSchema.parse(detail.json());
      expect(detailBody.operation.authorityClass).toBe("human-required");
      expect(detailBody.currentVersion).toBe(1);
      expect(detailBody.currentDocument).toEqual({ goal: "v1 goal" });
      expect(detailBody.proposedDocument).toEqual({
        goal: "confirmed via proposal",
      });

      // A forged digest never executes (AC4 altered).
      const forged = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: "f".repeat(64), expectedVersion: 1 },
      });
      expect(forged.statusCode).toBe(409);
      expect(forged.json().type).toBe(
        "urn:sv-playbook:problem:human-proposal-digest-mismatch",
      );
      expect(forged.json().recoveryHint).toBeTruthy();

      // Exact confirmation.
      const confirmed = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: proposal.digest, expectedVersion: 1 },
      });
      expect(confirmed.statusCode).toBe(200);
      const confirmedBody = confirmHumanProposalResponseSchema.parse(
        confirmed.json(),
      );
      expect(confirmedBody.proposal.status).toBe("confirmed");
      expect(confirmedBody.proposal.decidedBySessionId).toBe(built.sessionId);
      // AC3: the receipt links the agent proposer and the human confirmer.
      expect(confirmedBody.receipt.proposer).toEqual({
        principal: "agent",
        role: "planner",
        conversationId: "44444444-4444-4444-8444-444444444444",
        grantId: proposal.grantId,
      });
      expect(confirmedBody.receipt.confirmer).toEqual({
        principal: "human",
        sessionId: built.sessionId,
      });

      // The operation executed exactly once: intent v2 authored by the human.
      const intent = await built.app.inject({
        method: "GET",
        url: "/api/human-proposals?status=confirmed",
        headers: { cookie: built.cookie },
      });
      expect(intent.statusCode).toBe(200);
      const rows = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", built.projectId)
        .orderBy("version", "asc")
        .execute();
      expect(rows).toHaveLength(2);
      // AC5: authorship is the confirming human session — never the agent.
      expect(rows[1]!.author_session_id).toBe(built.sessionId);
      expect(rows[1]!.version).toBe(2);
      expect(rows[1]!.payload).toEqual({ goal: "confirmed via proposal" });

      // Replay: a second confirmation decides nothing, executes nothing.
      const replay = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: proposal.digest, expectedVersion: 1 },
      });
      expect(replay.statusCode).toBe(409);
      expect(replay.json().type).toBe(
        "urn:sv-playbook:problem:human-proposal-not-pending",
      );
      expect(replay.json().currentStatus).toBe("confirmed");
      const afterReplay = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", built.projectId)
        .execute();
      expect(afterReplay).toHaveLength(2);

      // The audit trail: IntentAmended + HumanProposalConfirmed events exist
      // with both authorships separated.
      const events = await db
        .selectFrom("app_events")
        .selectAll()
        .orderBy("sequence", "asc")
        .execute();
      const types = events.map((e) => e.event_type);
      expect(types).toContain("IntentAmended");
      expect(types).toContain("HumanProposalCreated");
      expect(types).toContain("HumanProposalConfirmed");
      const confirmedEvent = events.find(
        (e) => e.event_type === "HumanProposalConfirmed",
      )!;
      const payload = confirmedEvent.payload as Record<string, unknown>;
      expect(payload.proposerRole).toBe("planner");
      expect(payload.confirmedBySessionId).toBe(built.sessionId);
    });

    it("PKG-100-AC4 (stale): a version that moved expires the proposal and executes nothing", async () => {
      const { proposal } = await createGrantAndPropose({
        expectedVersion: 2,
        goal: "based on v2",
      });
      // A competing human amend moves the version to 3 first.
      const direct = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: proposal.digest, expectedVersion: 2 },
      });
      expect(direct.statusCode).toBe(200);
      // A second proposal based on the now-stale version 2.
      const stale = await createGrantAndPropose({
        expectedVersion: 2,
        goal: "stale base",
      });
      const res = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${stale.proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: stale.proposal.digest, expectedVersion: 2 },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().type).toBe(
        "urn:sv-playbook:problem:human-proposal-stale-version",
      );
      expect(res.json().currentVersion).toBe(3);
      expect(res.json().recoveryHint).toBeTruthy();
      const stored = await db
        .selectFrom("human_proposals")
        .selectAll()
        .where("id", "=", stale.proposal.id)
        .executeTakeFirstOrThrow();
      expect(stored.status).toBe("expired");
      // Nothing executed: still exactly 3 intent versions.
      const versions = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", built.projectId)
        .execute();
      expect(versions).toHaveLength(3);
    });

    it("PKG-100-AC4 (revoked): a proposal whose grant was revoked cannot confirm", async () => {
      const { grant, proposal } = await createGrantAndPropose({
        expectedVersion: 3,
        goal: "doomed by revocation",
      });
      await built.authority.revokeGrant({
        grantId: grant.id,
        expectedVersion: 1,
      });
      const res = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: proposal.digest, expectedVersion: 3 },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().type).toBe(
        "urn:sv-playbook:problem:delegation-grant-invalid",
      );
      const versions = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", built.projectId)
        .execute();
      expect(versions).toHaveLength(3);
    });

    it("reject: the human rejects with a reason; a later confirm is a typed conflict", async () => {
      const { proposal } = await createGrantAndPropose({
        expectedVersion: 3,
        goal: "rejected direction",
      });
      const rejected = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/reject`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { reason: "wrong direction" },
      });
      expect(rejected.statusCode).toBe(200);
      const body = rejectHumanProposalResponseSchema.parse(rejected.json());
      expect(body.proposal.status).toBe("rejected");
      expect(body.proposal.decisionReason).toBe("wrong direction");
      expect(body.proposal.decidedBySessionId).toBe(built.sessionId);

      const late = await built.app.inject({
        method: "POST",
        url: `/api/human-proposals/${proposal.id}/confirm`,
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: proposal.digest, expectedVersion: 3 },
      });
      expect(late.statusCode).toBe(409);
      expect(late.json().currentStatus).toBe("rejected");
    });

    it("exactly-once under concurrency: two parallel confirms produce one execution", async () => {
      const { proposal } = await createGrantAndPropose({
        expectedVersion: 3,
        goal: "concurrent confirm race",
      });
      const [first, second] = await Promise.all([
        built.app.inject({
          method: "POST",
          url: `/api/human-proposals/${proposal.id}/confirm`,
          headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
          payload: { digest: proposal.digest, expectedVersion: 3 },
        }),
        built.app.inject({
          method: "POST",
          url: `/api/human-proposals/${proposal.id}/confirm`,
          headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
          payload: { digest: proposal.digest, expectedVersion: 3 },
        }),
      ]);
      const statuses = [first.statusCode, second.statusCode].sort();
      expect(statuses).toEqual([200, 409]);
      const versions = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", built.projectId)
        .execute();
      expect(versions).toHaveLength(4);
      expect(versions[3]!.payload).toEqual({ goal: "concurrent confirm race" });
      expect(versions[3]!.author_session_id).toBe(built.sessionId);
    });

    it("invalid bodies are 422 problem+json; unknown proposals are 404", async () => {
      const bad = await built.app.inject({
        method: "POST",
        url: "/api/human-proposals/55555555-5555-4555-8555-555555555555/confirm",
        headers: { cookie: built.cookie, origin: ALLOWED_ORIGIN },
        payload: { digest: "short" },
      });
      expect(bad.statusCode).toBe(422);
      expect(bad.headers["content-type"]).toContain("application/problem+json");
      const missing = await built.app.inject({
        method: "GET",
        url: "/api/human-proposals/55555555-5555-4555-8555-555555555555",
        headers: { cookie: built.cookie },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().type).toBe(
        "urn:sv-playbook:problem:human-proposal-not-found",
      );
      const badOrigin = await built.app.inject({
        method: "POST",
        url: "/api/human-proposals/55555555-5555-4555-8555-555555555555/reject",
        headers: { cookie: built.cookie, origin: "http://evil.example" },
        payload: {},
      });
      expect(badOrigin.statusCode).toBe(403);
    });
  },
);
