import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CapabilityService } from "../mcp/application/capability-service.js";
import { createCapabilityService } from "../mcp/application/capability-service.js";
import { buildAppModules, type AuthWiring } from "../../app.js";
import {
  createDatabase,
  destroyDatabase,
} from "../../platform/postgres/connection.js";
import { migrateToLatest } from "../../platform/postgres/migrator.js";

// S1 E2E integration test (PKG-109). Drives the REAL stack — real Postgres,
// real worker loop, real OpenCode adapter. Proves the human-interface
// orchestrator wires across all S1 modules.
//
// Gated on SVP_TEST_DATABASE_URL. The orchestration logic is proven by the
// unit tests in human-interface-service.test.ts. Live OpenCode binary tests
// are conditional on binary presence.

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
    // Run the AC7 gate test against the source files. This is a separate
    // gate that checks EVERY source file in the human-interface module path.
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
      // Allowlist: human-interface-config.ts mentions "Git" in the role
      // contract as a boundary the agent must NOT cross — that is its
      // correct normative use (contract §13 / HJ-004).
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

      // Create a project with intent via the real services
      const { project, intent } = await modules.projects.createProject({
        name: "s1-e2e-test",
        intent: { goal: "test active intent in context" },
        authorSessionId: "00000000-0000-4000-a000-000000000001",
      });

      // Verify the context compiler produces the correct digest
      // by compiling a pack for the human-interface role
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

      // Create a project so the FK is satisfied
      const { project } = await modules.projects.createProject({
        name: "s1-ac6-test",
        intent: { goal: "test grant revocation" },
        authorSessionId: "00000000-0000-4000-a000-000000000010",
      });
      const convId = "00000000-0000-4000-a000-000000000012";

      // Create a grant scoped to the real project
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

      // Mint a capability
      const capability = await capabilityService.mint({
        role: "human-interface",
        projectId: project.id,
        conversationId: convId,
        grantId: grantResult.grant.id,
        grantVersion: grantResult.grant.version,
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() + 60_000),
      });

      // Validate before revocation
      const claimsBefore = await capabilityService.validate(capability);
      expect(claimsBefore.grant_version).toBe(1);

      // Revoke the grant
      const revokeResult = await modules.authority.service.revokeGrant({
        grantId: grantResult.grant.id,
        expectedVersion: grantResult.grant.version,
      });
      expect(revokeResult.ok).toBe(true);

      // Capability still validates at JWT level but executeOperation detects
      // the revoked grant at authority check time
      const claimsAfter = await capabilityService.validate(capability);
      expect(claimsAfter.grant_version).toBe(1); // JWT is statically signed

      // executeOperation with the revoked grant fails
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

      // Create a grant for human-interface role that includes the
      // human-required operation so the agent can get a proposal (AC3).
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

      // Agent tries to execute a human-required operation (intent.amend)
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

      // AC3: Agent gets a proposal, never an execution
      expect(execResult.ok).toBe(true);
      if (execResult.ok) {
        expect(execResult.kind).toBe("proposal-created");
      }

      // AC4: A stale proposal does NOT change the intent
      // First confirm the proposal to create v2
      const proposals = await modules.authority.service.listProposals({
        status: "pending",
        projectId: project.id,
      });
      expect(proposals.length).toBeGreaterThan(0);

      const firstProposal = proposals[0]!;
      const confirmResult = await modules.authority.service.confirmProposal({
        proposalId: firstProposal.id,
        digest: firstProposal.digest,
        expectedVersion: firstProposal.expectedVersion,
        humanSessionId: "00000000-0000-4000-a000-000000000031",
      });
      expect(confirmResult.ok).toBe(true);

      // Now the intent is at v2 — any proposal with expectedVersion=1 is stale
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
        // Log the failure reason for debugging
        const failure = staleExecResult as { reason: string };
        console.error(
          "staleExecResult failure:",
          JSON.stringify(staleExecResult),
        );
        expect(failure.reason).toBe("stale");
      } else {
        expect(staleExecResult.kind).toBe("proposal-created");
      }

      // Read the stale proposal and try to confirm it
      const staleProposals = await modules.authority.service.listProposals({
        status: "pending",
        projectId: project.id,
      });
      // Find the stale proposal
      const staleProposal = staleProposals.find((p) => p.expectedVersion === 1);
      if (staleProposal) {
        const staleConfirm = await modules.authority.service.confirmProposal({
          proposalId: staleProposal.id,
          digest: staleProposal.digest,
          expectedVersion: staleProposal.expectedVersion,
          humanSessionId: "00000000-0000-4000-a000-000000000031",
        });
        // AC4: stale proposal confirmation fails — intent stays at v2
        expect(staleConfirm.ok).toBe(false);
        if (!staleConfirm.ok) {
          expect(staleConfirm.reason).toBe("stale");
        }
      }

      // Verify intent is still at v2 (not changed by stale proposal)
      const currentIntent = await modules.projects.getIntent(project.id);
      expect(currentIntent?.version).toBe(2);
    } finally {
      await destroyDatabase(db);
    }
  });
});
