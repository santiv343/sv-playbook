import {
  operationDescriptorSchema,
  operationIdSchema,
  type OperationDescriptor,
} from "@sv-playbook/contracts/operations";

import type { OperationDefinition } from "../domain/operation-definition.js";

// Operation Registry (PKG-100, contract §10, REQ-007). The registry holds
// each operation definition exactly once and projects it to the stable,
// serializable descriptor every transport consumes. Definition mistakes are
// wiring-time failures (RegistryDefinitionError), never runtime surprises.

export class RegistryDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryDefinitionError";
  }
}

export interface OperationRegistry {
  list(): readonly OperationDefinition[];
  get(id: string): OperationDefinition | undefined;
  describe(id: string): OperationDescriptor | undefined;
  describeAll(): OperationDescriptor[];
}

function validateDefinition(
  definition: OperationDefinition,
  seen: ReadonlySet<string>,
): void {
  if (!operationIdSchema.safeParse(definition.id).success) {
    throw new RegistryDefinitionError(
      `malformed operation id: ${definition.id}`,
    );
  }
  if (seen.has(definition.id)) {
    throw new RegistryDefinitionError(
      `duplicate operation id: ${definition.id}`,
    );
  }
  if (definition.summary.trim().length === 0) {
    throw new RegistryDefinitionError(
      `operation ${definition.id} has an empty summary`,
    );
  }
  if (definition.authorityClass === "human-required") {
    // v1: a human-required operation goes through HumanProposal, which
    // carries expectedVersion (CAS) and produces a confirmation receipt.
    if (definition.idempotency !== "cas") {
      throw new RegistryDefinitionError(
        `human-required operation ${definition.id} must declare idempotency "cas"`,
      );
    }
    if (definition.receiptType === null) {
      throw new RegistryDefinitionError(
        `human-required operation ${definition.id} must declare a receiptType`,
      );
    }
  }
  const problemTypes = new Set<string>();
  for (const problem of definition.problems) {
    if (problemTypes.has(problem.type)) {
      throw new RegistryDefinitionError(
        `operation ${definition.id} declares problem ${problem.type} twice`,
      );
    }
    problemTypes.add(problem.type);
  }
}

// The projection: policy/metadata only — Zod schemas never serialize. The
// result is validated against the contract schema so a drifting projection
// fails here, at the source.
function projectDefinition(
  definition: OperationDefinition,
): OperationDescriptor {
  return operationDescriptorSchema.parse({
    id: definition.id,
    summary: definition.summary,
    authorityClass: definition.authorityClass,
    scopes: [...definition.scopes],
    executionMode: definition.executionMode,
    idempotency: definition.idempotency,
    eventType: definition.eventType,
    receiptType: definition.receiptType,
    problems: definition.problems.map((problem) => ({ ...problem })),
  });
}

export function createOperationRegistry(
  definitions: readonly OperationDefinition[],
): OperationRegistry {
  const byId = new Map<string, OperationDefinition>();
  for (const definition of definitions) {
    validateDefinition(definition, new Set(byId.keys()));
    byId.set(definition.id, definition);
  }
  const sorted = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  // Descriptors are computed once, at wiring time: the projection is stable
  // by construction (PKG-100-AC1).
  const descriptors = new Map(
    sorted.map((definition) => [definition.id, projectDefinition(definition)]),
  );

  return {
    list: () => sorted,
    get: (id) => byId.get(id),
    describe: (id) => descriptors.get(id),
    describeAll: () =>
      sorted.map((definition) => descriptors.get(definition.id)!),
  };
}
