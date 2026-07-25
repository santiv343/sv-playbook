import { amendIntentRequestSchema } from "@sv-playbook/contracts/projects";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { OperationDefinition } from "../domain/operation-definition.js";
import {
  createOperationRegistry,
  RegistryDefinitionError,
} from "./operation-registry.js";

// Operation Registry (PKG-100, contract §10, REQ-007 = PKG-100-AC1): one
// definition governs schema AND policy; the projected descriptor is stable
// across registry instances built from the same definitions, and malformed
// definitions fail at wiring time, never at runtime.

function readOperation(id: string): OperationDefinition {
  return {
    id,
    summary: `Reads ${id}.`,
    authorityClass: "delegable",
    scopes: ["project:read"],
    executionMode: "sync",
    idempotency: "none",
    eventType: null,
    receiptType: null,
    input: z.object({}).strict(),
    output: z.object({ ok: z.boolean() }),
    problems: [],
  };
}

function amendOperation(): OperationDefinition {
  return {
    id: "projects.intent.amend",
    summary: "Activates a new intent version for the project.",
    authorityClass: "human-required",
    scopes: ["project:intent"],
    executionMode: "sync",
    idempotency: "cas",
    eventType: "IntentAmended",
    receiptType: "human-proposal-receipt-v1",
    input: amendIntentRequestSchema,
    output: z.object({ done: z.boolean() }),
    problems: [
      {
        type: "urn:sv-playbook:problem:intent-version-conflict",
        status: 409,
        recoveryHint: "Refetch and retry with the current version.",
      },
    ],
  };
}

describe("createOperationRegistry", () => {
  it("rejects duplicate ids", () => {
    expect(() =>
      createOperationRegistry([
        readOperation("projects.list"),
        readOperation("projects.list"),
      ]),
    ).toThrow(RegistryDefinitionError);
  });

  it("rejects a malformed operation id", () => {
    expect(() =>
      createOperationRegistry([readOperation("Projects List")]),
    ).toThrow(RegistryDefinitionError);
  });

  it("rejects an empty summary", () => {
    const def = { ...readOperation("projects.list"), summary: "" };
    expect(() => createOperationRegistry([def])).toThrow(
      RegistryDefinitionError,
    );
  });

  it("a human-required operation must be CAS and carry a receipt type", () => {
    const noCas = { ...amendOperation(), idempotency: "none" as const };
    expect(() => createOperationRegistry([noCas])).toThrow(
      RegistryDefinitionError,
    );
    const noReceipt = { ...amendOperation(), receiptType: null };
    expect(() => createOperationRegistry([noReceipt])).toThrow(
      RegistryDefinitionError,
    );
  });

  it("rejects duplicate problem types within one definition", () => {
    const def = {
      ...amendOperation(),
      problems: [
        {
          type: "urn:sv-playbook:problem:intent-version-conflict",
          status: 409,
          recoveryHint: "retry",
        },
        {
          type: "urn:sv-playbook:problem:intent-version-conflict",
          status: 409,
          recoveryHint: "retry again",
        },
      ],
    };
    expect(() => createOperationRegistry([def])).toThrow(
      RegistryDefinitionError,
    );
  });
});

describe("PKG-100-AC1: one definition produces a stable schema/policy projection", () => {
  const definitions = () => [readOperation("projects.list"), amendOperation()];

  it("two registries built from the same definitions project byte-identical descriptors", () => {
    const first = createOperationRegistry(definitions());
    const second = createOperationRegistry(definitions());
    const firstProjection = JSON.stringify(first.describeAll());
    const secondProjection = JSON.stringify(second.describeAll());
    expect(firstProjection).toBe(secondProjection);
  });

  it("the projection is sorted by operation id and carries policy from the definition only", () => {
    const registry = createOperationRegistry(definitions());
    const descriptors = registry.describeAll();
    expect(descriptors.map((d) => d.id)).toEqual([
      "projects.intent.amend",
      "projects.list",
    ]);
    const amend = descriptors.find((d) => d.id === "projects.intent.amend")!;
    expect(amend.authorityClass).toBe("human-required");
    expect(amend.idempotency).toBe("cas");
    expect(amend.receiptType).toBe("human-proposal-receipt-v1");
    expect(amend.problems).toHaveLength(1);
    expect(amend.problems[0]!.recoveryHint.length).toBeGreaterThan(0);
  });

  it("the same definition parses and rejects the same inputs", () => {
    const registry = createOperationRegistry(definitions());
    const amend = registry.get("projects.intent.amend")!;
    const valid = {
      expectedVersion: 1,
      payload: { goal: "ship" },
      reason: "why",
    };
    expect(amend.input.safeParse(valid).success).toBe(true);
    expect(
      amend.input.safeParse({ ...valid, expectedVersion: 0 }).success,
    ).toBe(false);
    expect(registry.get("projects.missing")).toBeUndefined();
  });
});
