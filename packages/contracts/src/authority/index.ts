import { z } from "zod";

import { problemDetailsSchema } from "@sv-playbook/contracts/health";
import {
  operationDescriptorSchema,
  operationIdSchema,
  sha256DigestSchema,
} from "@sv-playbook/contracts/operations";

// Authority contracts (PKG-100, contract §4/§5/§7, REQ-008/REQ-009). Single
// authored source for the DelegationGrant, the HumanProposal lifecycle, the
// confirmation receipt that links the agent proposer and the human
// confirmer, the safe application-event payloads and the typed problems
// with their non-destructive recovery exits.
//
// Authority model (contract §4): a human delegates scoped operations to an
// agent role through a versioned, expiring, revocable grant. An agent never
// executes a human-required operation — it creates a typed proposal; the
// human confirms or rejects the EXACT digest; the receipt links both
// authorships. Audit never attributes an agent action to the human nor a
// human decision to the agent.

export const AGENT_ROLES = [
  "human-interface",
  "planner",
  "refuter",
  "implementer",
  "reviewer",
] as const;
export const agentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof agentRoleSchema>;

export const delegationGrantSchema = z.object({
  id: z.uuid(),
  // The delegating human session — a reference by value, never a credential.
  humanSessionId: z.uuid(),
  projectId: z.uuid(),
  conversationId: z.uuid(),
  role: agentRoleSchema,
  operationIds: z.array(operationIdSchema).min(1),
  // Bump-on-revoke version: a capability pinned to version N dies when the
  // grant moves to N+1 (contract §5).
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export type DelegationGrant = z.infer<typeof delegationGrantSchema>;

export const HUMAN_PROPOSAL_STATUSES = [
  "pending",
  "confirmed",
  "rejected",
  "expired",
] as const;
export const humanProposalStatusSchema = z.enum(HUMAN_PROPOSAL_STATUSES);
export type HumanProposalStatus = z.infer<typeof humanProposalStatusSchema>;

export const humanProposalSchema = z.object({
  id: z.uuid(),
  operationId: operationIdSchema,
  projectId: z.uuid(),
  conversationId: z.uuid(),
  grantId: z.uuid(),
  grantVersion: z.number().int().positive(),
  proposerRole: agentRoleSchema,
  // The canonical operation input the human is asked to approve. The digest
  // is sha256 over its RFC 8785 canonical form; confirmation covers exactly
  // this payload — no wildcards, no future payloads.
  payload: z.record(z.string(), z.unknown()),
  digest: sha256DigestSchema,
  expectedVersion: z.number().int().positive(),
  status: humanProposalStatusSchema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBySessionId: z.uuid().nullable(),
  decisionReason: z.string().min(1).nullable(),
});
export type HumanProposal = z.infer<typeof humanProposalSchema>;

// The durable receipt of a confirmation (REQ-009 step 5): it names the
// agent that proposed (role, conversation, grant) and the human session
// that confirmed the exact digest — two distinct principals, never merged.
export const HUMAN_PROPOSAL_RECEIPT_TYPE = "human-proposal-receipt-v1";

export const humanProposalReceiptSchema = z.object({
  receiptType: z.literal(HUMAN_PROPOSAL_RECEIPT_TYPE),
  proposalId: z.uuid(),
  operationId: operationIdSchema,
  digest: sha256DigestSchema,
  proposer: z.object({
    principal: z.literal("agent"),
    role: agentRoleSchema,
    conversationId: z.uuid(),
    grantId: z.uuid(),
  }),
  confirmer: z.object({
    principal: z.literal("human"),
    sessionId: z.uuid(),
  }),
  confirmedAt: z.iso.datetime(),
});
export type HumanProposalReceipt = z.infer<typeof humanProposalReceiptSchema>;

// Safe application events (PKG-022 stream): identifiers, digests and roles
// only — never payload documents, tokens or capabilities.
export const AUTHORITY_EVENT_TYPES = {
  delegationGrantCreated: "DelegationGrantCreated",
  delegationGrantRevoked: "DelegationGrantRevoked",
  humanProposalCreated: "HumanProposalCreated",
  humanProposalConfirmed: "HumanProposalConfirmed",
  humanProposalRejected: "HumanProposalRejected",
  humanProposalExpired: "HumanProposalExpired",
} as const;
export type AuthorityEventType =
  (typeof AUTHORITY_EVENT_TYPES)[keyof typeof AUTHORITY_EVENT_TYPES];

export const delegationGrantCreatedEventPayloadSchema = z.object({
  grantId: z.uuid(),
  projectId: z.uuid(),
  conversationId: z.uuid(),
  role: agentRoleSchema,
  operationIds: z.array(operationIdSchema).min(1),
  expiresAt: z.iso.datetime(),
});
export type DelegationGrantCreatedEventPayload = z.infer<
  typeof delegationGrantCreatedEventPayloadSchema
>;

export const delegationGrantRevokedEventPayloadSchema = z.object({
  grantId: z.uuid(),
  version: z.number().int().positive(),
  revokedAt: z.iso.datetime(),
});
export type DelegationGrantRevokedEventPayload = z.infer<
  typeof delegationGrantRevokedEventPayloadSchema
>;

export const humanProposalCreatedEventPayloadSchema = z.object({
  proposalId: z.uuid(),
  operationId: operationIdSchema,
  projectId: z.uuid(),
  conversationId: z.uuid(),
  proposerRole: agentRoleSchema,
  digest: sha256DigestSchema,
  expectedVersion: z.number().int().positive(),
  expiresAt: z.iso.datetime(),
});
export type HumanProposalCreatedEventPayload = z.infer<
  typeof humanProposalCreatedEventPayloadSchema
>;

export const humanProposalConfirmedEventPayloadSchema = z.object({
  proposalId: z.uuid(),
  operationId: operationIdSchema,
  projectId: z.uuid(),
  digest: sha256DigestSchema,
  proposerRole: agentRoleSchema,
  conversationId: z.uuid(),
  grantId: z.uuid(),
  confirmedBySessionId: z.uuid(),
  confirmedAt: z.iso.datetime(),
});
export type HumanProposalConfirmedEventPayload = z.infer<
  typeof humanProposalConfirmedEventPayloadSchema
>;

export const humanProposalRejectedEventPayloadSchema = z.object({
  proposalId: z.uuid(),
  operationId: operationIdSchema,
  rejectedBySessionId: z.uuid(),
  rejectedAt: z.iso.datetime(),
});
export type HumanProposalRejectedEventPayload = z.infer<
  typeof humanProposalRejectedEventPayloadSchema
>;

export const humanProposalExpiredEventPayloadSchema = z.object({
  proposalId: z.uuid(),
  operationId: operationIdSchema,
  expiredAt: z.iso.datetime(),
  cause: z.enum(["ttl", "stale-version"]),
});
export type HumanProposalExpiredEventPayload = z.infer<
  typeof humanProposalExpiredEventPayloadSchema
>;

// /api/human-proposals/* request/response bodies.
export const listHumanProposalsResponseSchema = z.object({
  proposals: z.array(humanProposalSchema),
});
export type ListHumanProposalsResponse = z.infer<
  typeof listHumanProposalsResponseSchema
>;

// The detail surface carries everything the human needs to decide without
// a second lookup: the operation descriptor (summary = consequences), the
// live target version/document and the proposed document the diff is
// computed over.
export const humanProposalDetailResponseSchema = z.object({
  proposal: humanProposalSchema,
  operation: operationDescriptorSchema,
  currentVersion: z.number().int().positive().nullable(),
  currentDocument: z.unknown().nullable(),
  proposedDocument: z.unknown(),
});
export type HumanProposalDetailResponse = z.infer<
  typeof humanProposalDetailResponseSchema
>;

// Confirmation is exact: the human presents the digest and expected version
// they were shown. Anything else is a typed conflict, never a silent yes.
export const confirmHumanProposalRequestSchema = z.object({
  digest: sha256DigestSchema,
  expectedVersion: z.number().int().positive(),
});
export type ConfirmHumanProposalRequest = z.infer<
  typeof confirmHumanProposalRequestSchema
>;

export const confirmHumanProposalResponseSchema = z.object({
  proposal: humanProposalSchema,
  receipt: humanProposalReceiptSchema,
});
export type ConfirmHumanProposalResponse = z.infer<
  typeof confirmHumanProposalResponseSchema
>;

export const rejectHumanProposalRequestSchema = z.object({
  reason: z.string().min(1).optional(),
});
export type RejectHumanProposalRequest = z.infer<
  typeof rejectHumanProposalRequestSchema
>;

export const rejectHumanProposalResponseSchema = z.object({
  proposal: humanProposalSchema,
});
export type RejectHumanProposalResponse = z.infer<
  typeof rejectHumanProposalResponseSchema
>;

// Problem type URNs emitted by the authority feature. Authored once here.
export const AUTHORITY_PROBLEM_TYPES = {
  proposalNotFound: "urn:sv-playbook:problem:human-proposal-not-found",
  proposalNotPending: "urn:sv-playbook:problem:human-proposal-not-pending",
  digestMismatch: "urn:sv-playbook:problem:human-proposal-digest-mismatch",
  staleVersion: "urn:sv-playbook:problem:human-proposal-stale-version",
  grantInvalid: "urn:sv-playbook:problem:delegation-grant-invalid",
  invalidRequest: "urn:sv-playbook:problem:authority-invalid-request",
} as const;
export type AuthorityProblemType =
  (typeof AUTHORITY_PROBLEM_TYPES)[keyof typeof AUTHORITY_PROBLEM_TYPES];

// The typed, non-destructive exits (PRINCIPLE-010). A failed confirmation
// never leaves the human or the agent without a next step.
export const PROPOSAL_NOT_PENDING_RECOVERY_HINT =
  "Reload the proposal inbox: this proposal was already decided or expired. If the change is still needed, ask the agent for a fresh proposal.";
export const DIGEST_MISMATCH_RECOVERY_HINT =
  "Refetch the proposal and confirm only the exact digest shown. Never confirm a payload you have not re-read.";
export const STALE_VERSION_RECOVERY_HINT =
  "The target version moved after the proposal was created, so the proposal is expired. Ask the agent to re-propose against the current version.";
export const GRANT_INVALID_RECOVERY_HINT =
  "The delegation grant behind this proposal was revoked or expired. Create a new grant and ask the agent to re-propose.";

// Typed problem bodies the authority feature emits (backend serializes with
// these types; the frontend parses them to render the recovery action).
export const proposalNotPendingProblemSchema = problemDetailsSchema.extend({
  currentStatus: humanProposalStatusSchema,
  recoveryHint: z.string().min(1),
});
export type ProposalNotPendingProblem = z.infer<
  typeof proposalNotPendingProblemSchema
>;

export const digestMismatchProblemSchema = problemDetailsSchema.extend({
  recoveryHint: z.string().min(1),
});
export type DigestMismatchProblem = z.infer<typeof digestMismatchProblemSchema>;

export const grantInvalidProblemSchema = problemDetailsSchema.extend({
  recoveryHint: z.string().min(1),
});
export type GrantInvalidProblem = z.infer<typeof grantInvalidProblemSchema>;

export const staleVersionProblemSchema = problemDetailsSchema.extend({
  currentVersion: z.number().int().positive(),
  recoveryHint: z.string().min(1),
});
export type StaleVersionProblem = z.infer<typeof staleVersionProblemSchema>;
