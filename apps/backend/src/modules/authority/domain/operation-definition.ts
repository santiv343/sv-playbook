import type { ZodType } from "zod";

import type {
  OperationAuthorityClass,
  OperationExecutionMode,
  OperationIdempotency,
  OperationProblem,
} from "@sv-playbook/contracts/operations";

// The single operation definition (contract §10): stable id, Zod
// input/output, authority class and scopes, sync/durable, idempotency/CAS,
// event/receipt and declared problems. Schema AND policy derive from this
// one object — transports (HTTP now, MCP in PKG-104) never re-declare them.
export interface OperationDefinition<I = unknown, O = unknown> {
  readonly id: string;
  // Human-facing summary: doubles as the "consequences" text on the human
  // proposal detail surface.
  readonly summary: string;
  readonly authorityClass: OperationAuthorityClass;
  readonly scopes: readonly string[];
  readonly executionMode: OperationExecutionMode;
  readonly idempotency: OperationIdempotency;
  readonly eventType: string | null;
  readonly receiptType: string | null;
  readonly input: ZodType<I>;
  readonly output: ZodType<O>;
  readonly problems: readonly OperationProblem[];
  // For CAS operations: extracts the human-reviewable document from a
  // validated input, so the proposal surface can diff it against the live
  // document without knowing the operation's payload shape.
  readonly extractDocument?: ((input: I) => unknown) | undefined;
}
