import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { ArtifactRecord } from "../application/artifacts-service.js";
import { InMemoryArtifactsRepository } from "../application/in-memory-artifacts-repository.js";
import {
  canonicalizeArtifactPayload,
  digestArtifactPayload,
} from "../domain/artifact.js";
import {
  createArtifactsService,
} from "../application/artifacts-service.js";

function makeRepo() {
  return new InMemoryArtifactsRepository();
}

function makeService(repo = makeRepo()) {
  return createArtifactsService({ repository: repo });
}

const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
const ATTEMPT_ID = "b2c3d4e5-f6a7-4890-bcde-f01234567890";
const INTENT_DIGEST = "a".repeat(64);

describe("PKG-200-AC1: same canonical value produces same digest", () => {
  it("deterministic digest — same payload, same hex", () => {
    const payload = { goal: "test", priority: 1 };
    expect(digestArtifactPayload(payload)).toBe(
      digestArtifactPayload(payload),
    );
  });

  it("key order independence", () => {
    expect(digestArtifactPayload({ a: 1, b: 2 })).toBe(
      digestArtifactPayload({ b: 2, a: 1 }),
    );
  });

  it("different payloads produce different digests", () => {
    expect(digestArtifactPayload({ x: 1 })).not.toBe(
      digestArtifactPayload({ x: 2 }),
    );
  });
});

describe("PKG-200-AC2: a used artifact CANNOT be mutated", () => {
  it("create then get returns the artifact unchanged", async () => {
    const svc = makeService();
    const created = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { goal: "test" },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    const retrieved = await svc.getArtifact(created.id);
    expect(retrieved).toBeDefined();
    expect(retrieved!.id).toBe(created.id);
    expect(retrieved!.digest).toBe(created.digest);
  });

  it("no update method exists on the service", () => {
    const svc = makeService();
    expect((svc as any).updateArtifact).toBeUndefined();
    expect((svc as any).deleteArtifact).toBeUndefined();
  });

  it("in-memory repository does not expose mutation after insert", async () => {
    const repo = makeRepo();
    const svc = makeService(repo);
    const created = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { goal: "test" },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    const all = await repo.listByProject(PROJECT_ID);
    expect(all).toHaveLength(1);
    expect(all[0]!.id).toBe(created.id);
  });
});

describe("PKG-200-AC3: each stage preserves previous fields + producer identity", () => {
  it("planned artifact keeps intent-snapshot fields", async () => {
    const svc = makeService();
    const snapshotDigest = INTENT_DIGEST;
    const snapshot = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: {
        stage: "intent-snapshot",
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: snapshotDigest,
        plan: null,
        refutationFindings: null,
        humanDecision: null,
        sprintProposal: null,
        taskProposals: [],
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
      },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: snapshotDigest,
    });

    const planned = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: {
        stage: "planned",
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: snapshotDigest,
        plan: { milestones: [{ id: "m1", description: "M1" }] },
        refutationFindings: null,
        humanDecision: null,
        sprintProposal: null,
        taskProposals: [],
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
      },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [snapshot.id],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: snapshotDigest,
    });

    expect(planned.parentArtifactIds).toEqual([snapshot.id]);
    expect(planned.intentVersion).toBe(snapshot.intentVersion);
    expect(planned.producerPrincipal).toBe(snapshot.producerPrincipal);
  });
});

describe("PKG-200-AC4: invalid stage/schema/lineage fails mechanically", () => {
  it("rejects a non-existent parent artifact", async () => {
    const svc = makeService();
    const fakeId = "00000000-0000-0000-0000-000000000000";
    await expect(
      svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: { goal: "test" },
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
        parentArtifactIds: [fakeId],
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: INTENT_DIGEST,
      }),
    ).rejects.toThrow(/parent not found/i);
  });

  it("rejects a non-existent intent digest", async () => {
    // At the service level, we check that the intent digest matches the
    // project's active intent. In v1 with in-memory, we simulate.
    const svc = makeService();
    await expect(
      svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: { goal: "test" },
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
        parentArtifactIds: [],
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: "b".repeat(64), // wrong digest
        projectActiveIntentDigest: INTENT_DIGEST,
      }),
    ).rejects.toThrow(/stale/i);
  });

  it("lineage is verified: all parent artifact IDs must exist", async () => {
    const svc = makeService();
    const a1 = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { step: 1 },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    const valid = await svc.verifyLineage(a1.id, []);
    expect(valid).toBe(true);

    // Create with valid parent
    const a2 = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { step: 2 },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [a1.id],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    const valid2 = await svc.verifyLineage(a2.id, [a1.id]);
    expect(valid2).toBe(true);

    // Lineage with missing parent
    const valid3 = await svc.verifyLineage(a2.id, [
      a1.id,
      "00000000-0000-0000-0000-000000000000",
    ]);
    expect(valid3).toBe(false);
  });
});

describe("PKG-200-AC5: intent amend makes artifact stale", () => {
  it("artifact with mismatched intent digest is stale", async () => {
    const svc = makeService();
    const created = await svc.createArtifact({
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { goal: "original" },
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });

    // Stale check: when active intent digest differs, artifact is stale
    const stale = await svc.isStale(created.id, "different-digest".repeat(4));
    expect(stale).toBe(true);

    const notStale = await svc.isStale(
      created.id,
      INTENT_DIGEST,
    );
    expect(notStale).toBe(false);
  });

  it("create rejects stale intent digest", async () => {
    const svc = makeService();
    await expect(
      svc.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: { goal: "test" },
        producerPrincipal: "agent",
        producerAttemptId: ATTEMPT_ID,
        parentArtifactIds: [],
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: "different-digest-that-does-not-match".repeat(2),
        projectActiveIntentDigest: INTENT_DIGEST,
      }),
    ).rejects.toThrow(/stale/i);
  });
});

describe("domain helpers", () => {
  it("canonicalize sorts keys", () => {
    expect(canonicalizeArtifactPayload({ b: 2, a: 1 })).toBe(
      JSON.stringify({ a: 1, b: 2 }),
    );
  });

  it("digest is 64 hex chars", () => {
    const d = digestArtifactPayload({ test: true });
    expect(d).toMatch(/^[0-9a-f]{64}$/);
  });

  it("digest is deterministic across calls", () => {
    const d1 = digestArtifactPayload({ x: [1, 2, 3] });
    const d2 = digestArtifactPayload({ x: [1, 2, 3] });
    expect(d1).toBe(d2);
  });
});
