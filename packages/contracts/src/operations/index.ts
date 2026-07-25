import { z } from "zod";

// Operation Registry contracts (PKG-100, contract §4/§10, REQ-007). Single
// authored source for the operation identity, the authority classes, the
// serializable descriptor every transport projects (HTTP now, MCP in
// PKG-104) and the transport-neutral problem catalog. One operation
// definition in the backend registry governs schema AND policy; this file
// owns the shapes that definition projects to — no transport re-declares
// them.

export const OPERATION_AUTHORITY_CLASSES = [
  "agent-owned",
  "delegable",
  "human-required",
  "system-only",
] as const;
export const operationAuthorityClassSchema = z.enum(
  OPERATION_AUTHORITY_CLASSES,
);
export type OperationAuthorityClass = z.infer<
  typeof operationAuthorityClassSchema
>;

export const OPERATION_EXECUTION_MODES = ["sync", "durable"] as const;
export const operationExecutionModeSchema = z.enum(OPERATION_EXECUTION_MODES);
export type OperationExecutionMode = z.infer<
  typeof operationExecutionModeSchema
>;

// v1 CAS discipline: the operation input carries expectedVersion and the
// backend applies a compare-and-swap against the live target version.
export const OPERATION_IDEMPOTENCY_MODES = ["none", "cas"] as const;
export const operationIdempotencySchema = z.enum(OPERATION_IDEMPOTENCY_MODES);
export type OperationIdempotency = z.infer<typeof operationIdempotencySchema>;

// Namespaced stable ids: `<domain>[.<subdomain>].<verb>` in lowercase
// kebab segments. The id is the registry key everywhere (grants, proposals,
// MCP tools) and never localizes or renames.
export const OPERATION_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
export const operationIdSchema = z.string().regex(OPERATION_ID_PATTERN);
export type OperationId = z.infer<typeof operationIdSchema>;

// Generic sha256-hex digest primitive (RFC 8785 canonical JSON digests for
// proposals and payloads). Projects keeps its intent-specific alias; new
// code uses this one.
export const sha256DigestSchema = z.string().regex(/^[0-9a-f]{64}$/);

// Every problem an operation can emit is declared with its HTTP status and
// a non-destructive recovery hint (PRINCIPLE-010): an agent that hits it
// always has a typed exit.
export const operationProblemSchema = z.object({
  type: z.string().regex(/^urn:sv-playbook:problem:[a-z0-9-]+$/),
  status: z.number().int().min(400).max(599),
  recoveryHint: z.string().min(1),
});
export type OperationProblem = z.infer<typeof operationProblemSchema>;

// The serializable projection of one registered operation. It carries
// everything a transport or a UI needs to present the operation without
// reading backend code — including the human-facing summary used as the
// "consequences" text on the proposal detail surface.
export const operationDescriptorSchema = z.object({
  id: operationIdSchema,
  summary: z.string().min(1),
  authorityClass: operationAuthorityClassSchema,
  scopes: z.array(z.string().min(1)),
  executionMode: operationExecutionModeSchema,
  idempotency: operationIdempotencySchema,
  eventType: z.string().min(1).nullable(),
  receiptType: z.string().min(1).nullable(),
  problems: z.array(operationProblemSchema),
});
export type OperationDescriptor = z.infer<typeof operationDescriptorSchema>;

export const listOperationsResponseSchema = z.object({
  operations: z.array(operationDescriptorSchema),
});
export type ListOperationsResponse = z.infer<
  typeof listOperationsResponseSchema
>;

// Transport-neutral problem catalog for the operations surface itself.
export const OPERATIONS_PROBLEM_TYPES = {
  unknownOperation: "urn:sv-playbook:problem:unknown-operation",
  operationForbidden: "urn:sv-playbook:problem:operation-forbidden",
  invalidOperationInput: "urn:sv-playbook:problem:invalid-operation-input",
} as const;
export type OperationsProblemType =
  (typeof OPERATIONS_PROBLEM_TYPES)[keyof typeof OPERATIONS_PROBLEM_TYPES];

// The initial S0 project operations registered by the authority module
// (PKG-100), classified per contract §4: reads are delegable, amend is
// human-required. The ids are registry facts shared with the frontend and
// future MCP tools; the input/output payload schemas stay authored in
// contracts/projects.
export const PROJECT_OPERATION_IDS = {
  listProjects: "projects.list",
  resumeProject: "projects.resume",
  getIntent: "projects.intent.get",
  amendIntent: "projects.intent.amend",
} as const;
export type ProjectOperationId =
  (typeof PROJECT_OPERATION_IDS)[keyof typeof PROJECT_OPERATION_IDS];
