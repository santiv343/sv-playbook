import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import type {
  ArtifactRecord,
  ArtifactsService,
} from "../../../artifacts/index.js";
import type { OperationExecutorContext } from "../../../authority/index.js";
import { createRequestRefutationHandler } from "../application/request-refutation-handler.js";

function createFakeArtifactsService(): ArtifactsService {
  const store = new Map<string, ArtifactRecord>();

  return {
    async createArtifact(input) {
      const id = randomUUID();
      const now = new Date();
      const record: ArtifactRecord = {
        id,
        kind: input.kind,
        schemaVersion: input.schemaVersion,
        value: input.value,
        digest:
          "1111111111111111111111111111111111111111111111111111111111111111",
        producerPrincipal: input.producerPrincipal,
        producerAttemptId: input.producerAttemptId,
        parentArtifactIds: input.parentArtifactIds,
        projectId: input.projectId,
        intentVersion: input.intentVersion,
        intentDigest: input.intentDigest,
        createdAt: now,
      };
      store.set(id, record);
      return record;
    },
    async getArtifact(id) {
      return store.get(id);
    },
    async listByProject() {
      return [...store.values()];
    },
    async verifyLineage() {
      return true;
    },
    async isStale() {
      return false;
    },
  };
}

function ctx(input: unknown): OperationExecutorContext {
  return { exec: {}, emit: async () => {}, input, humanSessionId: null };
}

function plannedValue(overrides?: Record<string, unknown>) {
  return {
    projectId: randomUUID(),
    intentVersion: 1,
    intentDigest:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    stage: "planned",
    plan: { milestones: [{ id: "m1", description: "Milestone 1" }] },
    refutationFindings: null,
    humanDecision: null,
    sprintProposal: null,
    taskProposals: [],
    producerPrincipal: "agent",
    producerAttemptId: randomUUID(),
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const validFindings = [
  {
    findingId: "f1",
    severity: "high" as const,
    claim: "Milestone ordering violates dependency constraints",
    evidence: "M2 depends on M1 but is scheduled before it",
    consequence: "Implementers will attempt M2 before M1 is ready",
    suggestedResolution: "Reorder milestones to M1 → M2",
  },
];

describe("PKG-202 requestRefutation handler", () => {
  describe("PKG-202-AC1: identity guard", () => {
    it("rejects when refuter attempt matches planner attempt", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const plannerAttemptId = randomUUID();
      const planned = await svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: plannedValue({ producerAttemptId: plannerAttemptId }),
        producerPrincipal: "agent",
        producerAttemptId: plannerAttemptId,
        parentArtifactIds: [],
        projectId: randomUUID(),
        intentVersion: 1,
        intentDigest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      });

      // same attempt ID = identity guard rejects
      const result = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: plannerAttemptId,
          refutationResult: {
            isNoMaterialFindings: false,
            findings: validFindings,
          },
        }),
      );
      expect(result.ok).toBe(false);
    });

    it("PKG-202-AC1: accepts when refuter attempt differs from planner attempt", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const plannerAttemptId = randomUUID();
      const refuterAttemptId = randomUUID();
      const planned = await svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: plannedValue({ producerAttemptId: plannerAttemptId }),
        producerPrincipal: "agent",
        producerAttemptId: plannerAttemptId,
        parentArtifactIds: [],
        projectId: randomUUID(),
        intentVersion: 1,
        intentDigest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      });

      const result = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: refuterAttemptId,
          refutationResult: {
            isNoMaterialFindings: false,
            findings: validFindings,
          },
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(
          (result.output as Record<string, unknown>).artifactId,
        ).toBeDefined();
      }
    });
  });

  describe("PKG-202-AC2: refuted artifact preserves plan + digest intact", () => {
    it("refuted artifact contains the same plan as the planned artifact", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const plannedPlan = {
        milestones: [
          { id: "m1", description: "Milestone 1" },
          { id: "m2", description: "Milestone 2" },
        ],
      };

      const planned = await svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: plannedValue({ plan: plannedPlan }),
        producerPrincipal: "agent",
        producerAttemptId: randomUUID(),
        parentArtifactIds: [],
        projectId: randomUUID(),
        intentVersion: 1,
        intentDigest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      });

      const result = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: randomUUID(),
          refutationResult: {
            isNoMaterialFindings: false,
            findings: validFindings,
          },
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        const out = result.output as { artifactId: string };
        const refuted = await svc.getArtifact(out.artifactId);
        const val = (refuted as ArtifactRecord).value as Record<
          string,
          unknown
        >;
        expect(val.plan).toEqual(plannedPlan);
        expect(val.intentDigest).toBe(planned.intentDigest);
        expect(val.stage).toBe("refuted");
      }
    });
  });

  describe("PKG-202-AC3: schema validation (contracts)", () => {
    it("handler rejects non-existent planned artifact", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const result = await handler.execute(
        ctx({
          plannedArtifactId: "00000000-0000-4000-8000-000000000000",
          refuterAttemptId: randomUUID(),
          refutationResult: {
            isNoMaterialFindings: false,
            findings: validFindings,
          },
        }),
      );
      expect(result.ok).toBe(false);
    });
  });

  describe("PKG-202-AC4: refuter receives no write capability", () => {
    it("handler does not expose createArtifact/update/delete — only requestRefutation", async () => {
      // The handler only provides `execute` — no write methods.
      const handler = createRequestRefutationHandler({
        artifactsService: createFakeArtifactsService(),
      });
      // The handler interface has only `execute` and optionally `readCurrentState`
      expect(typeof handler.execute).toBe("function");
      expect("createArtifact" in handler).toBe(false);
      expect("updateArtifact" in handler).toBe(false);
      expect("deleteArtifact" in handler).toBe(false);
    });
  });

  describe("PKG-202-AC5: retry does NOT overwrite prior findings", () => {
    it("each retry creates a new artifact; prior findings preserved", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const planned = await svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: plannedValue(),
        producerPrincipal: "agent",
        producerAttemptId: randomUUID(),
        parentArtifactIds: [],
        projectId: randomUUID(),
        intentVersion: 1,
        intentDigest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      });

      // First refutation
      const result1 = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: randomUUID(),
          refutationResult: {
            isNoMaterialFindings: false,
            findings: [
              {
                findingId: "retry-f1",
                severity: "high" as const,
                claim: "First finding",
                evidence: "Evidence 1",
                consequence: "Consequence 1",
                suggestedResolution: "Resolution 1",
              },
            ],
          },
        }),
      );
      expect(result1.ok).toBe(true);

      // Second refutation (retry) — different refuter
      const result2 = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: randomUUID(),
          refutationResult: {
            isNoMaterialFindings: false,
            findings: [
              {
                findingId: "retry-f2",
                severity: "critical" as const,
                claim: "Second finding",
                evidence: "Evidence 2",
                consequence: "Consequence 2",
                suggestedResolution: "Resolution 2",
              },
            ],
          },
        }),
      );
      expect(result2.ok).toBe(true);

      if (result1.ok && result2.ok) {
        const out1 = result1.output as { artifactId: string };
        const out2 = result2.output as { artifactId: string };
        const artifact1 = await svc.getArtifact(out1.artifactId);
        const artifact2 = await svc.getArtifact(out2.artifactId);
        expect(artifact1).toBeDefined();
        expect(artifact2).toBeDefined();
        expect((artifact1 as ArtifactRecord).id).not.toBe(
          (artifact2 as ArtifactRecord).id,
        );

        const val1 = (artifact1 as ArtifactRecord).value as Record<
          string,
          unknown
        >;
        const val2 = (artifact2 as ArtifactRecord).value as Record<
          string,
          unknown
        >;
        const findings1 = val1.refutationFindings as Array<
          Record<string, unknown>
        >;
        const findings2 = val2.refutationFindings as Array<
          Record<string, unknown>
        >;
        expect(findings1.length).toBeGreaterThan(0);
        expect(findings2.length).toBeGreaterThan(0);
        expect((findings1[0] as Record<string, unknown>).findingId).toBe(
          "retry-f1",
        );
        expect((findings2[0] as Record<string, unknown>).findingId).toBe(
          "retry-f2",
        );
      }
    });
  });

  describe("no-material-findings variant", () => {
    it("produces a justified finding when no material issues found", async () => {
      const svc = createFakeArtifactsService();
      const handler = createRequestRefutationHandler({ artifactsService: svc });

      const planned = await svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: plannedValue(),
        producerPrincipal: "agent",
        producerAttemptId: randomUUID(),
        parentArtifactIds: [],
        projectId: randomUUID(),
        intentVersion: 1,
        intentDigest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      });

      const result = await handler.execute(
        ctx({
          plannedArtifactId: planned.id,
          refuterAttemptId: randomUUID(),
          refutationResult: {
            isNoMaterialFindings: true,
            justification:
              "All dependencies correctly ordered after thorough review",
          },
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        const out = result.output as { artifactId: string };
        const refuted = await svc.getArtifact(out.artifactId);
        const val = refuted!.value as Record<string, unknown>;
        const findings = val.refutationFindings as Array<
          Record<string, unknown>
        >;
        expect(findings).toHaveLength(1);
        expect((findings[0] as Record<string, unknown>).findingId).toBe(
          "no-material-findings",
        );
        expect((findings[0] as Record<string, unknown>).severity).toBe("info");
      }
    });
  });
});
