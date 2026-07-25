import {
  amendIntentResponseSchema,
  createProjectResponseSchema,
  getIntentResponseSchema,
  listProjectsResponseSchema,
} from "@sv-playbook/contracts/projects";
import { PROJECT_OPERATION_IDS } from "@sv-playbook/contracts/operations";
import { HUMAN_PROPOSAL_RECEIPT_TYPE } from "@sv-playbook/contracts/authority";
import { describe, expect, it } from "vitest";

import { createInitialOperationDefinitions } from "./initial-operations.js";
import { createOperationRegistry } from "./operation-registry.js";

// Initial operation registrations (PKG-100): the S0 project reads/amend
// operations with the contract §4 classification — reads are delegable,
// amend is human-required. PKG-100-AC1 at the registry level: the same
// definitions project byte-identical descriptors across instances.

describe("initial S0 operation registrations", () => {
  it("registers exactly the four project operations with the §4 classification", () => {
    const registry = createOperationRegistry(
      createInitialOperationDefinitions(),
    );
    const descriptors = registry.describeAll();
    expect(descriptors.map((d) => d.id)).toEqual([
      "projects.intent.amend",
      "projects.intent.get",
      "projects.list",
      "projects.resume",
    ]);
    const byId = new Map(descriptors.map((d) => [d.id, d]));
    expect(byId.get(PROJECT_OPERATION_IDS.listProjects)!.authorityClass).toBe(
      "delegable",
    );
    expect(byId.get(PROJECT_OPERATION_IDS.resumeProject)!.authorityClass).toBe(
      "delegable",
    );
    expect(byId.get(PROJECT_OPERATION_IDS.getIntent)!.authorityClass).toBe(
      "delegable",
    );
    expect(byId.get(PROJECT_OPERATION_IDS.amendIntent)!.authorityClass).toBe(
      "human-required",
    );
    const amend = byId.get(PROJECT_OPERATION_IDS.amendIntent)!;
    expect(amend.idempotency).toBe("cas");
    expect(amend.eventType).toBe("IntentAmended");
    expect(amend.receiptType).toBe(HUMAN_PROPOSAL_RECEIPT_TYPE);
    expect(amend.summary.length).toBeGreaterThan(0);
  });

  it("PKG-100-AC1: two registries from the initial definitions are byte-identical", () => {
    const first = createOperationRegistry(createInitialOperationDefinitions());
    const second = createOperationRegistry(createInitialOperationDefinitions());
    expect(JSON.stringify(first.describeAll())).toBe(
      JSON.stringify(second.describeAll()),
    );
  });

  it("the amend input is the projects amend contract plus the project id", () => {
    const registry = createOperationRegistry(
      createInitialOperationDefinitions(),
    );
    const amend = registry.get(PROJECT_OPERATION_IDS.amendIntent)!;
    const valid = {
      projectId: "33333333-3333-4333-8333-333333333333",
      expectedVersion: 1,
      payload: { goal: "ship" },
      reason: "why",
    };
    expect(amend.input.safeParse(valid).success).toBe(true);
    expect(amend.input.safeParse({ ...valid, projectId: "nope" }).success).toBe(
      false,
    );
    // The output schema IS the projects amend response contract (identity).
    const list = registry.get(PROJECT_OPERATION_IDS.listProjects)!;
    expect(list.output).toBe(listProjectsResponseSchema);
    const resume = registry.get(PROJECT_OPERATION_IDS.resumeProject)!;
    expect(resume.output).toBe(createProjectResponseSchema);
    const getIntent = registry.get(PROJECT_OPERATION_IDS.getIntent)!;
    expect(getIntent.output).toBe(getIntentResponseSchema);
    expect(amend.output).toBe(amendIntentResponseSchema);
  });

  it("the amend definition extracts the human-reviewable document from the input", () => {
    const registry = createOperationRegistry(
      createInitialOperationDefinitions(),
    );
    const amend = registry.get(PROJECT_OPERATION_IDS.amendIntent)!;
    const input = {
      projectId: "33333333-3333-4333-8333-333333333333",
      expectedVersion: 1,
      payload: { goal: "ship", context: "local" },
      reason: "why",
    };
    expect(amend.extractDocument!(input)).toEqual({
      goal: "ship",
      context: "local",
    });
  });
});
