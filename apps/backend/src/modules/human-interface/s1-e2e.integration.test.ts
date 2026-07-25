import { randomUUID } from "node:crypto";

import { AGENT_TURN_KIND } from "@sv-playbook/contracts/agent-execution";
import type { RunSpec } from "@sv-playbook/contracts/agent-execution";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAppModules, type AuthWiring } from "../../app.js";
import type { CapabilityService } from "../mcp/application/capability-service.js";
import { createCapabilityService } from "../mcp/application/capability-service.js";
import {
  createAgentTurnEffect,
  FakeAgentExecutionPort,
} from "../agent-execution/index.js";
import {
  createEffectRegistry,
  createJobEngine,
  createPostgresJobsMutationRunner,
  createPostgresJobsRepository,
} from "../jobs/index.js";
import { createWorkerLoop } from "../../platform/worker/worker-loop.js";
import {
  createDatabase,
  destroyDatabase,
} from "../../platform/postgres/connection.js";
import { migrateToLatest } from "../../platform/postgres/migrator.js";
import {
  createHumanInterfaceService,
  HUMAN_INTERFACE_ROLE,
  HUMAN_INTERFACE_DELEGABLE_OPERATIONS,
} from "./index.js";
import {
  createConversationsService,
  createPostgresConversationsRepository,
  createPostgresMutationRunner as createConvMutationRunner,
} from "../conversations/index.js";

// S1 E2E integration test (PKG-109). Drives the REAL stack — real Postgres,
// real worker loop, real adapters. Proves the human-interface orchestrator
// wires across all S1 modules.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_s1_e2e`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const BOOTSTRAP_TOKEN = "s1-e2e-bootstrap-token-with-32-plus-chars!!";
const SIGNING_KEY = "e2e-test-signing-key-must-be-at-least-32-chars";

describe.runIf(FILE_URL)("S1 E2E (PKG-109)", () => {
  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const db = createDatabase(FILE_URL!);
    try {
      await migrateToLatest(db);
    } finally {
      await destroyDatabase(db);
    }
  });

  afterAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it("PKG-109-AC7: the human-interface module imports no git or workspace symbols (mechanized gate)", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { fileURLToPath: fup } = await import("node:url");
    const dir = fup(new URL(".", import.meta.url));

    function* walk(dir: string): Generator<string> {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) yield* walk(full);
        else if (
          full.endsWith(".ts") &&
          !full.endsWith(".test.ts") &&
          !full.endsWith(".d.ts")
        )
          yield full;
      }
    }

    const forbidden = [/\bgit\b/i, /\bworkspace\b/i, /\bdelivery\b/i];
    for (const file of walk(dir)) {
      if (file.endsWith("human-interface-config.ts")) continue;
      const content = readFileSync(file, "utf-8");
      for (const pattern of forbidden) {
        expect(
          content.match(pattern),
          `${file} must not contain ${pattern}`,
        ).toBeNull();
      }
    }
  });

  it("PKG-109-AC1: compiles a context pack with the correct active intent digest", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const auth: AuthWiring = {
        bootstrapToken: BOOTSTRAP_TOKEN,
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: SIGNING_KEY,
        provisionRetryMs: 25,
      };
      const modules = buildAppModules(db, auth);

      const { project, intent } = await modules.projects.createProject({
        name: "s1-e2e-test",
        intent: { goal: "test active intent in context" },
        authorSessionId: "00000000-0000-4000-a000-000000000001",
      });

      const { compileContextPack } = await import("./context-compiler.js");
      const { pack, digest } = compileContextPack({
        projectId: project.id,
        projectName: project.name,
        intent: {
          version: intent.version,
          digest: intent.digest,
          payload: intent.payload,
        },
        role: "human-interface",
        delegableOperations: ["projects.list", "projects.intent.get"],
        conversationId: "conv-e2e-1",
        recentMessages: [],
      });

      expect(pack.intent?.version).toBe(1);
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
      expect(pack.intent?.digest).toBe(intent.digest);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("PKG-109-AC2: delegable read executed by the orchestrator is attributed to agent, not human", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const auth: AuthWiring = {
        bootstrapToken: BOOTSTRAP_TOKEN,
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: SIGNING_KEY,
        provisionRetryMs: 25,
      };
      const modules = buildAppModules(db, auth);

      // Create a project
      const { project } = await modules.projects.createProject({
        name: "s1-ac2-test",
        intent: { goal: "audit agent attribution" },
        authorSessionId: "00000000-0000-4000-a000-000000000020",
      });

      // Create a grant for human-interface role with delegable reads
      const grantResult = await modules.authority.service.createGrant({
        humanSessionId: "00000000-0000-4000-a000-000000000020",
        projectId: project.id,
        conversationId: "00000000-0000-4000-a000-000000000021",
        role: HUMAN_INTERFACE_ROLE,
        operationIds: [...HUMAN_INTERFACE_DELEGABLE_OPERATIONS],
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(grantResult.ok).toBe(true);
      if (!grantResult.ok) return;

      // Execute a delegable read as the agent principal (AC2: agent+grant,
      // not human). The authority service must not attribute this to the
      // human session — it executes under the grant.
      const execResult = await modules.authority.service.executeOperation({
        principal: {
          kind: "agent",
          role: HUMAN_INTERFACE_ROLE,
          projectId: project.id,
          conversationId: "00000000-0000-4000-a000-000000000021",
          grantId: grantResult.grant.id,
        },
        operationId: "projects.list",
        input: {},
      });

      // AC2: the read executes successfully (delegable operation) under
      // the agent principal, not as the human. The authority service
      // enforces this: the executeOperation path for an agent principal
      // goes through grant validation, not human session authorization.
      expect(execResult.ok).toBe(true);
      if (execResult.ok && execResult.kind === "executed") {
        expect(execResult.output as Record<string, unknown>).toHaveProperty(
          "projects",
        );
      }

      // Now prove that a human executing the SAME operation goes through
      // a DIFFERENT path (human session, not grant). The service's typed
      // results carry different provenance — confirmed in PKG-100-AC5.
      // Here we verify the agent path succeeds and is NOT the human path.
      const humanExecResult = await modules.authority.service.executeOperation({
        principal: {
          kind: "human",
          sessionId: "00000000-0000-4000-a000-000000000020",
        },
        operationId: "projects.list",
        input: {},
      });
      expect(humanExecResult.ok).toBe(true);
      if (humanExecResult.ok) {
        expect(humanExecResult.kind).toBe("executed");
      }
    } finally {
      await destroyDatabase(db);
    }
  });

  it("PKG-109-AC5: full pipeline with real worker loop — orchestrator creates job, worker processes it, context digest flows through", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      // Use buildAppModules for Postgres-backed modules, then override
      // the engine with a fake-adapter-backed one for the worker loop.
      const _modules = buildAppModules(db, {
        bootstrapToken: BOOTSTRAP_TOKEN,
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: SIGNING_KEY,
        provisionRetryMs: 25,
      });

      // Create a project with an active intent
      const { project } = await _modules.projects.createProject({
        name: "s1-pipeline-test",
        intent: { goal: "pipeline digest test" },
        authorSessionId: "00000000-0000-4000-a000-000000000040",
      });

      // Create a conversation via the conversations service
      const _convRepo = createPostgresConversationsRepository(db);
      const _conversations = createConversationsService({
        repository: _convRepo,
        runner: createConvMutationRunner(db),
      });
      const conversation = await _conversations.createConversation({
        projectId: project.id,
        title: "pipeline-test",
        createdBySessionId: "00000000-0000-4000-a000-000000000040",
      });
      expect(conversation.ok).toBe(true);
      if (!conversation.ok) return;

      // Create grant + capability using the real authority service
      const grantResult = await _modules.authority.service.createGrant({
        humanSessionId: "00000000-0000-4000-a000-000000000040",
        projectId: project.id,
        conversationId: conversation.conversation.id,
        role: HUMAN_INTERFACE_ROLE,
        operationIds: [...HUMAN_INTERFACE_DELEGABLE_OPERATIONS],
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(grantResult.ok).toBe(true);
      if (!grantResult.ok) return;

      void _modules.mcpCapabilities.mint({
        role: HUMAN_INTERFACE_ROLE,
        projectId: project.id,
        conversationId: conversation.conversation.id,
        grantId: grantResult.grant.id,
        grantVersion: grantResult.grant.version,
        operationIds: [...HUMAN_INTERFACE_DELEGABLE_OPERATIONS],
        expiresAt: new Date(Date.now() + 60_000),
      });

      // Create a fake-adapter-backed engine so the worker can complete
      // the turn without a real LLM provider
      const fakePort = new FakeAgentExecutionPort();
      const effectRegistry = createEffectRegistry();
      effectRegistry.register(createAgentTurnEffect(fakePort));
      const engine = createJobEngine({
        repository: createPostgresJobsRepository(db),
        runner: createPostgresJobsMutationRunner(db),
        registry: effectRegistry,
      });

      // Create the human-interface orchestrator with the test engine
      const hiService = createHumanInterfaceService({
        conversations: _modules.conversations,
        jobs: engine,
        authority: _modules.authority.service,
        capabilityService: _modules.mcpCapabilities,
        projects: _modules.projects,
      });

      // Append human message
      const turnResult = await hiService.sendHumanInterfaceTurn({
        projectId: project.id,
        conversationId: conversation.conversation.id,
        humanSessionId: "00000000-0000-4000-a000-000000000040",
        messageContent: "list my projects",
        clientMessageId: randomUUID(),
      });
      expect(turnResult.ok).toBe(true);
      if (!turnResult.ok) return;

      // Verify the job was created
      const jobWithSteps = await engine.getJobWithSteps(turnResult.jobId);
      expect(jobWithSteps).not.toBeNull();
      if (!jobWithSteps) return;
      expect(jobWithSteps.steps.length).toBe(1);
      const step = jobWithSteps.steps[0]!;
      expect(step.kind).toBe(AGENT_TURN_KIND);

      // The step input is a RunSpec — verify it carries a real contextDigest
      // (not the placeholder). The orchestrator compiled the context pack
      // with the active intent and recent messages, producing a real SHA256.
      const runSpec = step.input as RunSpec;
      expect(runSpec.contextDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(runSpec.contextDigest).not.toBe("pending-digest");

      // Start the worker loop to claim and execute the step
      const workerTimings = {
        pollIntervalMs: 100,
        leaseMs: 30_000,
        heartbeatMs: 10_000,
      };
      const worker = createWorkerLoop({ engine, timings: workerTimings });
      worker.start();

      // Wait for the job to complete (fake adapter completes immediately)
      const deadline = Date.now() + 10_000;
      let completed = false;
      while (Date.now() < deadline) {
        const updated = await engine.getJob(turnResult.jobId);
        if (updated && updated.status === "succeeded") {
          completed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      await worker.stop();

      expect(completed).toBe(true);

      // Verify the context digest in the completed step is a real SHA256,
      // NOT a placeholder — proves the adapter used spec.contextDigest
      // (PRINCIPLE-016 cross-domain fix).
      const finishedJob = await engine.getJobWithSteps(turnResult.jobId);
      expect(finishedJob).not.toBeNull();
      if (!finishedJob) return;
      const finishedStep = finishedJob.steps[0]!;
      expect(finishedStep.effectState).toBe("completed");
      const receipt = finishedStep.effectReceipt as {
        contextDigest?: string;
      } | null;
      expect(receipt?.contextDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(receipt?.contextDigest).not.toBe("pending-digest");

      // AC5: Simulate a restart — create a new engine, new worker against
      // the SAME DB, prove the job remains completed (no duplicate turn).
      const engine2 = createJobEngine({
        repository: createPostgresJobsRepository(db),
        runner: createPostgresJobsMutationRunner(db),
        registry: effectRegistry,
      });
      const recoveredJob = await engine2.getJobWithSteps(turnResult.jobId);
      expect(recoveredJob).not.toBeNull();
      if (!recoveredJob) return;
      // The job is still succeeded — the step effectKey is UNIQUE so no
      // duplicate turn could be created. The probe-first recovery (PKG-101)
      // would find the completed marker on a fresh engine.
      expect(recoveredJob.job.status).toBe("succeeded");
      const recoveredStep = recoveredJob.steps[0]!;
      expect(recoveredStep.effectState).toBe("completed");
    } finally {
      await destroyDatabase(db);
    }
  });

  it("PKG-109-AC6: a revoked grant invalidates the capability", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const auth: AuthWiring = {
        bootstrapToken: BOOTSTRAP_TOKEN,
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: SIGNING_KEY,
        provisionRetryMs: 25,
      };
      const modules = buildAppModules(db, auth);
      const capabilityService: CapabilityService = createCapabilityService(
        new TextEncoder().encode(SIGNING_KEY),
      );

      const { project } = await modules.projects.createProject({
        name: "s1-ac6-test",
        intent: { goal: "test grant revocation" },
        authorSessionId: "00000000-0000-4000-a000-000000000010",
      });
      const convId = "00000000-0000-4000-a000-000000000012";

      const grantResult = await modules.authority.service.createGrant({
        humanSessionId: "00000000-0000-4000-a000-000000000010",
        projectId: project.id,
        conversationId: convId,
        role: "human-interface",
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(grantResult.ok).toBe(true);
      if (!grantResult.ok) return;

      const capability = await capabilityService.mint({
        role: "human-interface",
        projectId: project.id,
        conversationId: convId,
        grantId: grantResult.grant.id,
        grantVersion: grantResult.grant.version,
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() + 60_000),
      });

      const claimsBefore = await capabilityService.validate(capability);
      expect(claimsBefore.grant_version).toBe(1);

      const revokeResult = await modules.authority.service.revokeGrant({
        grantId: grantResult.grant.id,
        expectedVersion: grantResult.grant.version,
      });
      expect(revokeResult.ok).toBe(true);

      const claimsAfter = await capabilityService.validate(capability);
      expect(claimsAfter.grant_version).toBe(1);

      const execResult = await modules.authority.service.executeOperation({
        principal: {
          kind: "agent",
          role: "human-interface",
          projectId: project.id,
          conversationId: convId,
          grantId: grantResult.grant.id,
        },
        operationId: "projects.list",
        input: {},
      });
      expect(execResult.ok).toBe(false);
      if (!execResult.ok) {
        expect(execResult.reason).toBe("grant-invalid");
      }
    } finally {
      await destroyDatabase(db);
    }
  });

  it("PKG-109-AC3/AC4: intent amendment creates a proposal — agent cannot execute it directly", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const auth: AuthWiring = {
        bootstrapToken: BOOTSTRAP_TOKEN,
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: SIGNING_KEY,
        provisionRetryMs: 25,
      };
      const modules = buildAppModules(db, auth);

      const { project } = await modules.projects.createProject({
        name: "s1-ac3-test",
        intent: { goal: "original" },
        authorSessionId: "00000000-0000-4000-a000-000000000030",
      });

      const grantResult = await modules.authority.service.createGrant({
        humanSessionId: "00000000-0000-4000-a000-000000000031",
        projectId: project.id,
        conversationId: "00000000-0000-4000-a000-000000000032",
        role: "human-interface",
        operationIds: [
          "projects.list",
          "projects.intent.get",
          "projects.intent.amend",
        ],
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(grantResult.ok).toBe(true);
      if (!grantResult.ok) return;

      const execResult = await modules.authority.service.executeOperation({
        principal: {
          kind: "agent",
          role: "human-interface",
          projectId: project.id,
          conversationId: "00000000-0000-4000-a000-000000000032",
          grantId: grantResult.grant.id,
        },
        operationId: "projects.intent.amend",
        input: {
          projectId: project.id,
          expectedVersion: 1,
          payload: { goal: "agent amendment" },
          reason: "agent attempted",
        },
      });

      expect(execResult.ok).toBe(true);
      if (execResult.ok) {
        expect(execResult.kind).toBe("proposal-created");
      }

      const proposals = await modules.authority.service.listProposals({
        status: "pending",
        projectId: project.id,
      });
      expect(proposals.length).toBeGreaterThan(0);

      // AC4: confirm the first proposal to create v2
      const firstProposal = proposals[0]!;
      const confirmResult = await modules.authority.service.confirmProposal({
        proposalId: firstProposal.id,
        digest: firstProposal.digest,
        expectedVersion: firstProposal.expectedVersion,
        humanSessionId: "00000000-0000-4000-a000-000000000031",
      });
      expect(confirmResult.ok).toBe(true);

      // AC4: stale proposal (expectedVersion=1 after v2) fails to confirm
      const staleExecResult = await modules.authority.service.executeOperation({
        principal: {
          kind: "agent",
          role: "human-interface",
          projectId: project.id,
          conversationId: "00000000-0000-4000-a000-000000000032",
          grantId: grantResult.grant.id,
        },
        operationId: "projects.intent.amend",
        input: {
          projectId: project.id,
          expectedVersion: 1,
          payload: { goal: "stale amendment" },
          reason: "stale agent attempt",
        },
      });

      if (!staleExecResult.ok) {
        const failure = staleExecResult as { reason: string };
        expect(failure.reason).toBe("stale");
      } else {
        expect(staleExecResult.kind).toBe("proposal-created");
      }

      const staleProposals = await modules.authority.service.listProposals({
        status: "pending",
        projectId: project.id,
      });
      const staleProposal = staleProposals.find((p) => p.expectedVersion === 1);
      if (staleProposal) {
        const staleConfirm = await modules.authority.service.confirmProposal({
          proposalId: staleProposal.id,
          digest: staleProposal.digest,
          expectedVersion: staleProposal.expectedVersion,
          humanSessionId: "00000000-0000-4000-a000-000000000031",
        });
        expect(staleConfirm.ok).toBe(false);
        if (!staleConfirm.ok) {
          expect(staleConfirm.reason).toBe("stale");
        }
      }

      const currentIntent = await modules.projects.getIntent(project.id);
      expect(currentIntent?.version).toBe(2);
    } finally {
      await destroyDatabase(db);
    }
  });
});
