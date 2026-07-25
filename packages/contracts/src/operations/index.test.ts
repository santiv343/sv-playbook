import { describe, expect, it } from "vitest";

import {
  listOperationsResponseSchema,
  OPERATION_AUTHORITY_CLASSES,
  OPERATION_EXECUTION_MODES,
  OPERATION_ID_PATTERN,
  OPERATION_IDEMPOTENCY_MODES,
  OPERATIONS_PROBLEM_TYPES,
  PROJECT_OPERATION_IDS,
  operationAuthorityClassSchema,
  operationDescriptorSchema,
  operationIdSchema,
  operationProblemSchema,
  sha256DigestSchema,
} from "./index.js";

// Operation Registry contracts (PKG-100, contract §4/§10, REQ-007). The
// authority classes, descriptor shape and problem catalog are the single
// authored source every transport (HTTP now, MCP in PKG-104) derives from.

describe("operation authority classes (contract §4)", () => {
  it("declares exactly the four contract classes, in order", () => {
    expect(OPERATION_AUTHORITY_CLASSES).toEqual([
      "agent-owned",
      "delegable",
      "human-required",
      "system-only",
    ]);
  });

  it("rejects invented classes", () => {
    expect(operationAuthorityClassSchema.safeParse("admin").success).toBe(
      false,
    );
    expect(
      operationAuthorityClassSchema.safeParse("human-delegate").success,
    ).toBe(false);
  });
});

describe("operation ids", () => {
  it.each([
    "projects.list",
    "projects.intent.get",
    "projects.intent.amend",
    "planning.cycle.request",
  ])("accepts namespaced id %s", (id) => {
    expect(operationIdSchema.safeParse(id).success).toBe(true);
  });

  it.each([
    "Projects.List",
    "projects",
    "projects..list",
    "projects.",
    ".projects.list",
    "projects.list spaces",
    "projects/list",
  ])("rejects malformed id %s", (id) => {
    expect(operationIdSchema.safeParse(id).success).toBe(false);
  });
});

describe("operation descriptor", () => {
  const descriptor = {
    id: "projects.intent.amend",
    summary: "Activates a new intent version for the project.",
    authorityClass: "human-required",
    scopes: ["project:intent"],
    executionMode: "sync",
    idempotency: "cas",
    eventType: "IntentAmended",
    receiptType: "human-proposal-receipt-v1",
    problems: [
      {
        type: "urn:sv-playbook:problem:intent-version-conflict",
        status: 409,
        recoveryHint: "Refetch and retry with the current version.",
      },
    ],
  };

  it("round-trips a valid descriptor", () => {
    expect(operationDescriptorSchema.parse(descriptor)).toEqual(descriptor);
  });

  it("rejects a descriptor whose problem has no recovery hint (PRINCIPLE-010)", () => {
    const parsed = operationDescriptorSchema.safeParse({
      ...descriptor,
      problems: [{ type: "urn:sv-playbook:problem:x", status: 409 }],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a descriptor with a non-urn problem type", () => {
    const parsed = operationDescriptorSchema.safeParse({
      ...descriptor,
      problems: [
        { type: "intent-conflict", status: 409, recoveryHint: "retry" },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects unknown execution/idempotency modes", () => {
    expect(OPERATION_EXECUTION_MODES).toEqual(["sync", "durable"]);
    expect(OPERATION_IDEMPOTENCY_MODES).toEqual(["none", "cas"]);
    expect(
      operationDescriptorSchema.safeParse({
        ...descriptor,
        executionMode: "async",
      }).success,
    ).toBe(false);
    expect(
      operationDescriptorSchema.safeParse({
        ...descriptor,
        idempotency: "idempotent-key",
      }).success,
    ).toBe(false);
  });

  it("validates the list projection response", () => {
    expect(
      listOperationsResponseSchema.parse({ operations: [descriptor] })
        .operations,
    ).toHaveLength(1);
  });
});

describe("operations problem types", () => {
  it("authors the transport-neutral catalog once", () => {
    expect(OPERATIONS_PROBLEM_TYPES).toEqual({
      unknownOperation: "urn:sv-playbook:problem:unknown-operation",
      operationForbidden: "urn:sv-playbook:problem:operation-forbidden",
      invalidOperationInput: "urn:sv-playbook:problem:invalid-operation-input",
    });
  });
});

describe("sha256 digest primitive", () => {
  it("accepts exactly 64 lowercase hex chars", () => {
    expect(sha256DigestSchema.safeParse("a".repeat(64)).success).toBe(true);
    expect(sha256DigestSchema.safeParse("A".repeat(64)).success).toBe(false);
    expect(sha256DigestSchema.safeParse("a".repeat(63)).success).toBe(false);
    expect(OPERATION_ID_PATTERN.test("projects.intent.amend")).toBe(true);
  });
});

describe("initial S0 project operation ids (PKG-100)", () => {
  it("declares the stable ids classified per contract §4", () => {
    expect(PROJECT_OPERATION_IDS).toEqual({
      listProjects: "projects.list",
      resumeProject: "projects.resume",
      getIntent: "projects.intent.get",
      amendIntent: "projects.intent.amend",
    });
    for (const id of Object.values(PROJECT_OPERATION_IDS)) {
      expect(operationIdSchema.safeParse(id).success).toBe(true);
    }
  });
});
