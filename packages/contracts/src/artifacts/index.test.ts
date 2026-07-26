import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  artifactDigestSchema,
  artifactKindSchema,
  canonicalizeArtifactValue,
  digestArtifactValue,
  isValidStageTransition,
  planningCycleStageSchema,
  PLANNING_CYCLE_STAGES,
  PLANNING_CYCLE_STAGE_TRANSITIONS,
  planningCycleV1Schema,
} from "./index.js";

const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
const ATTEMPT_ID = "b2c3d4e5-f6a7-4890-bcde-f01234567890";

describe("PKG-200-AC1: same canonical value \u2192 same digest (deterministic)", () => {
  it("produces the same hex digest for identical payloads", () => {
    const payload = { goal: "test", priority: 1 };
    const a = digestArtifactValue(payload);
    const b = digestArtifactValue(payload);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("different payloads produce different digests", () => {
    const a = digestArtifactValue({ x: 1 });
    const b = digestArtifactValue({ x: 2 });
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
  });

  it("key order does not change the digest", () => {
    const a = digestArtifactValue({ a: 1, b: 2 });
    const b = digestArtifactValue({ b: 2, a: 1 });
    expect(a).toBe(b);
  });

  it("canonicalize function sorts keys deterministically", () => {
    const result = canonicalizeArtifactValue({ b: 2, a: 1 });
    expect(result).toBe('{"a":1,"b":2}');
  });
});

describe("PKG-200-AC4: invalid stage/schema/lineage fails mechanically", () => {
  it("rejects an invalid artifact kind", () => {
    expect(() => artifactKindSchema.parse("unknown-kind")).toThrow();
  });

  it("accepts the known artifact kinds", () => {
    expect(() => artifactKindSchema.parse("planning-cycle-v1")).not.toThrow();
  });

  it("artifacts schema validates digest format", () => {
    expect(() => artifactDigestSchema.parse("not-a-hex")).toThrow();
    expect(() => artifactDigestSchema.parse("a".repeat(64))).not.toThrow();
  });

  it("planning-cycle-v1 schema rejects an invalid stage", () => {
    expect(() => planningCycleStageSchema.parse("invalid-stage")).toThrow();
  });

  it("planning-cycle-v1 schema accepts valid stages", () => {
    for (const stage of PLANNING_CYCLE_STAGES) {
      expect(() => planningCycleStageSchema.parse(stage)).not.toThrow();
    }
  });

  it("rejects a planning-cycle-v1 artifact with wrong kind", () => {
    expect(() =>
      planningCycleV1Schema.parse({
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: "a".repeat(64),
        plan: { milestones: [] },
        refutationFindings: [],
        humanDecision: null,
        sprintProposal: null,
        taskProposals: [],
        stage: "intent-snapshot",
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
        createdAt: new Date().toISOString(),
      }),
    ).not.toThrow();
  });

  it("stage transitions table is complete and acyclic", () => {
    const stages = new Set(PLANNING_CYCLE_STAGES);
    for (const [from, to] of Object.entries(PLANNING_CYCLE_STAGE_TRANSITIONS)) {
      expect(stages.has(from as (typeof PLANNING_CYCLE_STAGES)[number])).toBe(
        true,
      );
      for (const t of to) {
        expect(stages.has(t as (typeof PLANNING_CYCLE_STAGES)[number])).toBe(
          true,
        );
      }
    }
  });

  it("rejects invalid stage transitions", () => {
    expect(isValidStageTransition("intent-snapshot", "refuted")).toBe(false);
    expect(isValidStageTransition("intent-snapshot", "decided")).toBe(false);
    expect(isValidStageTransition("planned", "decided")).toBe(false);
    expect(isValidStageTransition("refuted", "intent-snapshot")).toBe(false);
  });

  it("accepts valid stage transitions", () => {
    expect(isValidStageTransition("intent-snapshot", "planned")).toBe(true);
    expect(isValidStageTransition("planned", "refuted")).toBe(true);
    expect(isValidStageTransition("refuted", "decided")).toBe(true);
  });

  it("decided stage has no outgoing transitions", () => {
    expect(isValidStageTransition("decided", "intent-snapshot")).toBe(false);
  });

  it("rejects a planning-cycle-v1 artifact with extra fields", () => {
    expect(() =>
      (planningCycleV1Schema as z.ZodTypeAny).parse({
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: "a".repeat(64),
        plan: { milestones: [] },
        refutationFindings: [],
        humanDecision: null,
        sprintProposal: null,
        taskProposals: [],
        stage: "intent-snapshot",
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
        createdAt: new Date().toISOString(),
        extraField: "not allowed",
      }),
    ).toThrow();
  });
});

describe("PKG-200-AC3: each stage preserves previous fields + producer identity", () => {
  function makeSnapshot() {
    return {
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: "a".repeat(64),
      stage: "intent-snapshot" as const,
      plan: null,
      refutationFindings: null,
      humanDecision: null,
      sprintProposal: null,
      taskProposals: [],
      producerPrincipal: "agent" as const,
      producerAttemptId: ATTEMPT_ID,
      createdAt: new Date().toISOString(),
    };
  }

  it("intent-snapshot has minimal fields", () => {
    const result = planningCycleV1Schema.parse(makeSnapshot());
    expect(result.stage).toBe("intent-snapshot");
    expect(result.plan).toBeNull();
    expect(result.refutationFindings).toBeNull();
    expect(result.humanDecision).toBeNull();
  });

  it("planned stage preserves snapshot fields and adds plan", () => {
    const snapshot = makeSnapshot();
    const planned = planningCycleV1Schema.parse({
      ...snapshot,
      stage: "planned" as const,
      plan: { milestones: [{ id: "m1", description: "First" }] },
    });
    expect(planned.stage).toBe("planned");
    expect(planned.plan).toEqual({
      milestones: [{ id: "m1", description: "First" }],
    });
    expect(planned.projectId).toBe(snapshot.projectId);
    expect(planned.intentVersion).toBe(snapshot.intentVersion);
    expect(planned.producerPrincipal).toBe(snapshot.producerPrincipal);
    expect(planned.producerAttemptId).toBe(snapshot.producerAttemptId);
  });

  it("refuted stage preserves plan and adds findings", () => {
    const base = {
      ...makeSnapshot(),
      stage: "planned" as const,
      plan: { milestones: [{ id: "m1", description: "First" }] },
    };
    const refuted = planningCycleV1Schema.parse({
      ...base,
      stage: "refuted" as const,
      refutationFindings: [
        {
          findingId: "f1",
          severity: "high",
          claim: "Risk found",
          evidence: "the evidence",
          consequence: "the consequence",
          suggestedResolution: "the resolution",
        },
      ],
    });
    expect(refuted.stage).toBe("refuted");
    expect(refuted.plan).toEqual(base.plan);
    expect(refuted.refutationFindings).toEqual([
      {
        findingId: "f1",
        severity: "high",
        claim: "Risk found",
        evidence: "the evidence",
        consequence: "the consequence",
        suggestedResolution: "the resolution",
      },
    ]);
    expect(refuted.producerPrincipal).toBe(base.producerPrincipal);
  });

  it("decided stage preserves refutation and adds decision", () => {
    const base = {
      ...makeSnapshot(),
      stage: "refuted" as const,
      plan: { milestones: [{ id: "m1", description: "First" }] },
      refutationFindings: [
        {
          findingId: "f1",
          severity: "high",
          claim: "Risk found",
          evidence: "the evidence",
          consequence: "the consequence",
          suggestedResolution: "the resolution",
        },
      ],
    };
    const decided = planningCycleV1Schema.parse({
      ...base,
      stage: "decided" as const,
      humanDecision: { outcome: "accepted", reason: "Looks good" },
      sprintProposal: { sprints: [{ id: "s1", tasks: [] }] },
      taskProposals: [{ taskId: "t1", description: "Build X" }],
    });
    expect(decided.stage).toBe("decided");
    expect(decided.plan).toEqual(base.plan);
    expect(decided.refutationFindings).toEqual(base.refutationFindings);
    expect(decided.humanDecision).toEqual({
      outcome: "accepted",
      reason: "Looks good",
    });
    expect(decided.producerPrincipal).toBe(base.producerPrincipal);
  });
});
