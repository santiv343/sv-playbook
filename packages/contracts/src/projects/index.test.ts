import { describe, expect, it } from "vitest";

import {
  amendIntentRequestSchema,
  amendIntentResponseSchema,
  createProjectRequestSchema,
  createProjectResponseSchema,
  getIntentResponseSchema,
  INTENT_CONFLICT_RECOVERY_HINT,
  intentAmendedEventPayloadSchema,
  intentConflictProblemSchema,
  intentPayloadSchema,
  intentVersionSchema,
  listProjectsResponseSchema,
  PROJECT_EVENT_TYPES,
  PROJECTS_PROBLEM_TYPES,
  projectCreatedEventPayloadSchema,
  resumeProjectResponseSchema,
  type IntentPayload,
  type IntentVersion,
} from "./index.js";

// Contracts for the projects/intent feature (PKG-021). Single authored
// source for the canonical intent payload, version metadata, API bodies,
// safe event types, and problem details (REQ-005, contract §8/§11).

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const DIGEST = "a".repeat(64);
const NOW = "2026-07-25T12:00:00.000Z";

const payload: IntentPayload = {
  goal: "Ship the S0 slice",
  context: "local-first",
  constraints: ["no cloud"],
};

const version1: IntentVersion = {
  projectId: PROJECT_ID,
  version: 1,
  parentVersion: null,
  authorSessionId: SESSION_ID,
  digest: DIGEST,
  reason: "Project created",
  payload,
  createdAt: NOW,
};

describe("intentPayloadSchema (canonical payload)", () => {
  it("accepts a minimal payload with only a goal", () => {
    const parsed = intentPayloadSchema.parse({ goal: "g" });
    expect(parsed).toEqual({ goal: "g" });
  });

  it("rejects unknown keys so the digest stays meaningful", () => {
    expect(() =>
      intentPayloadSchema.parse({ goal: "g", plan: "not intent" }),
    ).toThrow();
  });

  it("rejects an empty goal", () => {
    expect(() => intentPayloadSchema.parse({ goal: "" })).toThrow();
  });
});

describe("intentVersionSchema", () => {
  it("parses a full version row view", () => {
    expect(intentVersionSchema.parse(version1)).toEqual(version1);
  });

  it("rejects a non-sha256-hex digest", () => {
    expect(() =>
      intentVersionSchema.parse({ ...version1, digest: "not-a-digest" }),
    ).toThrow();
  });

  it("rejects an empty reason (every version says why it exists)", () => {
    expect(() =>
      intentVersionSchema.parse({ ...version1, reason: "" }),
    ).toThrow();
  });
});

describe("request/response bodies", () => {
  it("createProjectRequestSchema takes name + intent, reason optional", () => {
    const parsed = createProjectRequestSchema.parse({
      name: "sv-playbook",
      intent: payload,
    });
    expect(parsed.name).toBe("sv-playbook");
    expect(parsed.reason).toBeUndefined();
  });

  it("createProjectRequestSchema rejects an empty name", () => {
    expect(() =>
      createProjectRequestSchema.parse({ name: "", intent: payload }),
    ).toThrow();
  });

  it("amendIntentRequestSchema makes expectedVersion obligatory", () => {
    expect(() =>
      amendIntentRequestSchema.parse({ payload, reason: "tighten scope" }),
    ).toThrow();
    expect(() =>
      amendIntentRequestSchema.parse({
        expectedVersion: 0,
        payload,
        reason: "tighten scope",
      }),
    ).toThrow();
    const parsed = amendIntentRequestSchema.parse({
      expectedVersion: 1,
      payload,
      reason: "tighten scope",
    });
    expect(parsed.expectedVersion).toBe(1);
  });

  it("amendIntentRequestSchema requires a human reason", () => {
    expect(() =>
      amendIntentRequestSchema.parse({
        expectedVersion: 1,
        payload,
        reason: "",
      }),
    ).toThrow();
  });

  it("response schemas parse their documented shapes", () => {
    const project = {
      id: PROJECT_ID,
      name: "sv-playbook",
      createdAt: NOW,
      activeIntentVersion: 1,
    };
    const version2 = {
      ...version1,
      version: 2,
      parentVersion: 1,
      digest: "b".repeat(64),
    };
    expect(
      createProjectResponseSchema.parse({ project, intent: version1 }),
    ).toEqual({ project, intent: version1 });
    expect(
      resumeProjectResponseSchema.parse({ project, intent: version1 }),
    ).toEqual({ project, intent: version1 });
    expect(getIntentResponseSchema.parse({ intent: version1 })).toEqual({
      intent: version1,
    });
    expect(
      amendIntentResponseSchema.parse({
        previous: version1,
        current: version2,
      }),
    ).toEqual({ previous: version1, current: version2 });
    const list = listProjectsResponseSchema.parse({
      projects: [{ ...project, activeIntentDigest: DIGEST }],
    });
    expect(list.projects).toHaveLength(1);
  });
});

describe("intent conflict problem (409)", () => {
  it("carries the current version, digest, payload and a recovery hint", () => {
    const problem = intentConflictProblemSchema.parse({
      type: PROJECTS_PROBLEM_TYPES.intentConflict,
      title: "Intent version conflict",
      status: 409,
      detail: "The active intent version moved.",
      currentVersion: 3,
      currentDigest: DIGEST,
      currentPayload: payload,
      recoveryHint: INTENT_CONFLICT_RECOVERY_HINT,
      observedAt: NOW,
    });
    expect(problem.currentVersion).toBe(3);
    expect(problem.recoveryHint).toContain("expectedVersion");
  });

  it("rejects a conflict body without recovery hint", () => {
    expect(() =>
      intentConflictProblemSchema.parse({
        type: PROJECTS_PROBLEM_TYPES.intentConflict,
        title: "Intent version conflict",
        status: 409,
        currentVersion: 3,
        currentDigest: DIGEST,
        currentPayload: payload,
      }),
    ).toThrow();
  });
});

describe("safe event types", () => {
  it("declares exactly ProjectCreated and IntentAmended", () => {
    expect(PROJECT_EVENT_TYPES).toEqual({
      projectCreated: "ProjectCreated",
      intentAmended: "IntentAmended",
    });
  });

  it("event payloads carry references and digest, never the raw session", () => {
    const created = projectCreatedEventPayloadSchema.parse({
      projectId: PROJECT_ID,
      name: "sv-playbook",
      intentVersion: 1,
      digest: DIGEST,
    });
    expect(created.intentVersion).toBe(1);
    const amended = intentAmendedEventPayloadSchema.parse({
      projectId: PROJECT_ID,
      version: 2,
      parentVersion: 1,
      digest: DIGEST,
      reason: "tighten scope",
    });
    expect(amended.parentVersion).toBe(1);
  });
});
