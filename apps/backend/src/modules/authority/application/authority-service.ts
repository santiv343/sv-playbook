import { randomUUID } from "node:crypto";

import {
  AUTHORITY_EVENT_TYPES,
  HUMAN_PROPOSAL_RECEIPT_TYPE,
  type AgentRole,
  type HumanProposalReceipt,
  type HumanProposalStatus,
} from "@sv-playbook/contracts/authority";
import type {
  OperationAuthorityClass,
  OperationDescriptor,
} from "@sv-playbook/contracts/operations";

import { digestCanonicalPayload } from "../domain/canonical.js";
import type { OperationRegistry } from "./operation-registry.js";

// Authority application service (PKG-100, contract §4/§5/§7, REQ-007/008/009).
// Owns the use cases: create/revoke delegation grant, execute an operation
// under the authority matrix, create/list/confirm/reject human proposals.
// Depends on the repository and runner ports only; Postgres and HTTP are
// adapters on either side.
//
// Invariants enforced here (and re-checked at the storage layer):
// - an agent principal NEVER executes a human-required operation: it gets a
//   typed HumanProposal with canonical payload + digest + expected version;
// - a confirmation revalidates the human session (route), the pending
//   status, the exact digest, the live grant and the CAS version — then
//   executes exactly once, inside ONE transaction with the proposal
//   transition and both events;
// - the receipt links the agent proposer (role/conversation/grant) and the
//   human confirmer (session) as distinct principals; audit never merges
//   them;
// - every failure is a typed result with a non-destructive exit.

export interface DelegationGrantRecord {
  readonly id: string;
  readonly humanSessionId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly role: AgentRole;
  readonly operationIds: readonly string[];
  readonly version: number;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface HumanProposalRecord {
  readonly id: string;
  readonly operationId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly grantId: string;
  readonly grantVersion: number;
  readonly proposerRole: AgentRole;
  readonly payload: Record<string, unknown>;
  readonly digest: string;
  readonly expectedVersion: number;
  readonly status: HumanProposalStatus;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly decidedAt: Date | null;
  readonly decidedBySessionId: string | null;
  readonly decisionReason: string | null;
}

// Opaque at this layer: the Postgres adapter narrows it to its Kysely
// transaction; the in-memory adapter ignores it (contract §3).
export type AuthorityExecutorHandle = unknown;

export interface MutationAndEvent {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

export interface AuthorityRepository {
  insertGrant(
    exec: AuthorityExecutorHandle,
    grant: DelegationGrantRecord,
  ): Promise<void>;
  findGrant(id: string): Promise<DelegationGrantRecord | null>;
  // CAS: revoke only while the grant is still at expectedVersion and not
  // already revoked. Exactly one concurrent revocation wins.
  revokeGrant(
    exec: AuthorityExecutorHandle,
    input: {
      id: string;
      expectedVersion: number;
      newVersion: number;
      revokedAt: Date;
    },
  ): Promise<boolean>;

  insertProposal(
    exec: AuthorityExecutorHandle,
    proposal: HumanProposalRecord,
  ): Promise<void>;
  findProposal(id: string): Promise<HumanProposalRecord | null>;
  // Row lock inside the caller's transaction: the confirmation/rejection
  // decision serializes on this row, so a proposal is decided exactly once.
  lockProposal(
    exec: AuthorityExecutorHandle,
    id: string,
  ): Promise<HumanProposalRecord | null>;
  // Transition of a row the caller already locked. The full record is
  // returned by the service from its in-memory copy after the write.
  updateProposalDecision(
    exec: AuthorityExecutorHandle,
    input: {
      id: string;
      status: HumanProposalStatus;
      decidedAt: Date;
      decidedBySessionId: string | null;
      decisionReason: string | null;
    },
  ): Promise<void>;
  listProposals(filter: {
    status?: HumanProposalStatus | undefined;
    projectId?: string | undefined;
  }): Promise<HumanProposalRecord[]>;
}

export interface AuthorityTransactionContext {
  readonly exec: AuthorityExecutorHandle;
  // Appends a safe application event in the SAME transaction; a rejected
  // payload rolls the mutation back with it (PKG-022 allowlist).
  emit(event: MutationAndEvent): Promise<void>;
}

// The mutation+events transaction boundary: everything a use case does in
// one call commits or rolls back together, under the event writer lock.
export interface AuthorityRunner {
  run<T>(mutate: (ctx: AuthorityTransactionContext) => Promise<T>): Promise<T>;
}

export type OperationExecutionOutcome =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "stale";
      readonly currentVersion: number;
      readonly currentDigest: string;
    };

export interface OperationExecutorContext {
  readonly exec: AuthorityExecutorHandle;
  readonly emit: (event: MutationAndEvent) => Promise<void>;
  // Validated against the definition's input schema before dispatch.
  readonly input: unknown;
  // The confirming/acting human session; null for agent executions of
  // delegable operations.
  readonly humanSessionId: string | null;
}

export interface OperationHandler {
  execute(ctx: OperationExecutorContext): Promise<OperationExecutionOutcome>;
  // For CAS operations: the live target version + human-reviewable document,
  // used by the proposal detail surface to render the diff.
  readCurrentState?(
    input: unknown,
  ): Promise<{ version: number; document: unknown } | null>;
}

export type OperationHandlers = ReadonlyMap<string, OperationHandler>;

export type OperationPrincipal =
  | { readonly kind: "human"; readonly sessionId: string }
  | {
      readonly kind: "agent";
      readonly role: AgentRole;
      readonly projectId: string;
      readonly conversationId: string;
      readonly grantId: string;
    };

export interface CreateGrantInput {
  readonly humanSessionId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly role: AgentRole;
  readonly operationIds: readonly string[];
  readonly expiresAt: Date;
}

export type CreateGrantResult =
  | { readonly ok: true; readonly grant: DelegationGrantRecord }
  | {
      readonly ok: false;
      readonly reason: "unknown-operation";
      readonly operationId: string;
    }
  | {
      readonly ok: false;
      readonly reason: "operation-not-delegable";
      readonly operationId: string;
    }
  | { readonly ok: false; readonly reason: "invalid-expiry" };

export type RevokeGrantResult =
  | { readonly ok: true; readonly grant: DelegationGrantRecord }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly currentVersion: number;
    };

export type ExecuteOperationResult =
  | { readonly ok: true; readonly kind: "executed"; readonly output: unknown }
  | {
      readonly ok: true;
      readonly kind: "proposal-created";
      readonly proposal: HumanProposalRecord;
    }
  | { readonly ok: false; readonly reason: "unknown-operation" }
  | { readonly ok: false; readonly reason: "invalid-input" }
  | {
      readonly ok: false;
      readonly reason: "forbidden";
      readonly authorityClass: OperationAuthorityClass;
    }
  | { readonly ok: false; readonly reason: "grant-invalid" }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "stale";
      readonly currentVersion: number;
      readonly currentDigest: string;
    };

export type ConfirmProposalResult =
  | {
      readonly ok: true;
      readonly proposal: HumanProposalRecord;
      readonly receipt: HumanProposalReceipt;
    }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "not-pending";
      readonly currentStatus: HumanProposalStatus;
    }
  | { readonly ok: false; readonly reason: "digest-mismatch" }
  | { readonly ok: false; readonly reason: "grant-invalid" }
  | { readonly ok: false; readonly reason: "target-not-found" }
  | {
      readonly ok: false;
      readonly reason: "stale";
      readonly currentVersion: number;
      readonly currentDigest: string;
    };

export type RejectProposalResult =
  | { readonly ok: true; readonly proposal: HumanProposalRecord }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "not-pending";
      readonly currentStatus: HumanProposalStatus;
    };

export type ProposalDetailResult =
  | {
      readonly ok: true;
      readonly proposal: HumanProposalRecord;
      readonly operation: OperationDescriptor;
      readonly currentVersion: number | null;
      readonly currentDocument: unknown;
      readonly proposedDocument: unknown;
    }
  | { readonly ok: false; readonly reason: "not-found" };

export interface AuthorityService {
  createGrant(input: CreateGrantInput): Promise<CreateGrantResult>;
  revokeGrant(input: {
    grantId: string;
    expectedVersion: number;
  }): Promise<RevokeGrantResult>;
  executeOperation(input: {
    principal: OperationPrincipal;
    operationId: string;
    input: unknown;
  }): Promise<ExecuteOperationResult>;
  listProposals(filter: {
    status?: HumanProposalStatus | undefined;
    projectId?: string | undefined;
  }): Promise<HumanProposalRecord[]>;
  getProposalDetail(proposalId: string): Promise<ProposalDetailResult>;
  confirmProposal(input: {
    proposalId: string;
    digest: string;
    expectedVersion: number;
    humanSessionId: string;
  }): Promise<ConfirmProposalResult>;
  rejectProposal(input: {
    proposalId: string;
    humanSessionId: string;
    reason?: string | undefined;
  }): Promise<RejectProposalResult>;
}

export interface AuthorityServiceDeps {
  readonly repository: AuthorityRepository;
  readonly runner: AuthorityRunner;
  readonly registry: OperationRegistry;
  readonly handlers: OperationHandlers;
  readonly now?: () => Date;
  readonly createId?: () => string;
  // Time a proposal stays confirmable. v1 default below; an instance
  // override graduates only with evidence (PRINCIPLE-013 ladder).
  readonly proposalTtlMs?: number;
}

const DEFAULT_PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

export function createAuthorityService(
  deps: AuthorityServiceDeps,
): AuthorityService {
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => randomUUID());
  const proposalTtlMs = deps.proposalTtlMs ?? DEFAULT_PROPOSAL_TTL_MS;
  const { repository, runner, registry, handlers } = deps;

  // Wiring invariant: every human-required operation needs an execution
  // handler — a confirmation without one would be a dead end (system bug,
  // fail fast at composition).
  for (const definition of registry.list()) {
    if (
      definition.authorityClass === "human-required" &&
      !handlers.get(definition.id)
    ) {
      throw new Error(
        `no execution handler registered for human-required operation ${definition.id}`,
      );
    }
  }
  for (const operationId of handlers.keys()) {
    if (!registry.get(operationId)) {
      throw new Error(
        `handler registered for unknown operation ${operationId}`,
      );
    }
  }

  function grantValidity(
    grant: DelegationGrantRecord | null,
  ): grant is DelegationGrantRecord {
    return (
      grant !== null && grant.revokedAt === null && grant.expiresAt > now()
    );
  }

  async function validateAgentGrant(
    principal: Extract<OperationPrincipal, { kind: "agent" }>,
    operationId: string,
  ): Promise<DelegationGrantRecord | null> {
    const grant = await repository.findGrant(principal.grantId);
    if (!grantValidity(grant)) return null;
    if (grant.projectId !== principal.projectId) return null;
    if (grant.conversationId !== principal.conversationId) return null;
    if (grant.role !== principal.role) return null;
    if (!grant.operationIds.includes(operationId)) return null;
    return grant;
  }

  async function runHandler(
    ctx: AuthorityTransactionContext,
    operationId: string,
    input: unknown,
    humanSessionId: string | null,
  ): Promise<OperationExecutionOutcome> {
    const handler = handlers.get(operationId);
    const definition = registry.get(operationId)!;
    if (!handler) {
      // Only delegable/agent-owned operations may lack a handler in v1, and
      // they must not reach execution without one — typed gap, not a crash.
      return { ok: false, reason: "not-found" };
    }
    const outcome = await handler.execute({
      exec: ctx.exec,
      emit: ctx.emit,
      input,
      humanSessionId,
    });
    if (outcome.ok) {
      // The handler's output must honor the SAME definition's output schema.
      definition.output.parse(outcome.output);
    }
    return outcome;
  }

  function mapOutcome(
    outcome: OperationExecutionOutcome,
  ): ExecuteOperationResult {
    if (outcome.ok)
      return { ok: true, kind: "executed", output: outcome.output };
    if (outcome.reason === "stale") {
      return {
        ok: false,
        reason: "stale",
        currentVersion: outcome.currentVersion,
        currentDigest: outcome.currentDigest,
      };
    }
    return { ok: false, reason: "not-found" };
  }

  return {
    async createGrant(input) {
      for (const operationId of input.operationIds) {
        const definition = registry.get(operationId);
        if (!definition) {
          return { ok: false, reason: "unknown-operation", operationId };
        }
        // A grant delegates human authority to an agent: only delegable and
        // human-required operations can appear (contract §4).
        if (
          definition.authorityClass !== "delegable" &&
          definition.authorityClass !== "human-required"
        ) {
          return { ok: false, reason: "operation-not-delegable", operationId };
        }
      }
      const createdAt = now();
      if (input.expiresAt <= createdAt) {
        return { ok: false, reason: "invalid-expiry" };
      }
      const grant: DelegationGrantRecord = {
        id: createId(),
        humanSessionId: input.humanSessionId,
        projectId: input.projectId,
        conversationId: input.conversationId,
        role: input.role,
        operationIds: [...input.operationIds],
        version: 1,
        createdAt,
        expiresAt: input.expiresAt,
        revokedAt: null,
      };
      await runner.run(async ({ exec, emit }) => {
        await repository.insertGrant(exec, grant);
        await emit({
          eventType: AUTHORITY_EVENT_TYPES.delegationGrantCreated,
          payload: {
            grantId: grant.id,
            projectId: grant.projectId,
            conversationId: grant.conversationId,
            role: grant.role,
            operationIds: [...grant.operationIds],
            expiresAt: grant.expiresAt.toISOString(),
          },
        });
      });
      return { ok: true, grant };
    },

    async revokeGrant({ grantId, expectedVersion }) {
      const existing = await repository.findGrant(grantId);
      if (!existing) {
        return { ok: false, reason: "not-found" };
      }
      const revokedAt = now();
      const won = await runner.run(async ({ exec, emit }) => {
        const wonCas = await repository.revokeGrant(exec, {
          id: grantId,
          expectedVersion,
          newVersion: expectedVersion + 1,
          revokedAt,
        });
        if (wonCas) {
          await emit({
            eventType: AUTHORITY_EVENT_TYPES.delegationGrantRevoked,
            payload: {
              grantId,
              version: expectedVersion + 1,
              revokedAt: revokedAt.toISOString(),
            },
          });
        }
        return wonCas;
      });
      if (!won) {
        const current = await repository.findGrant(grantId);
        return {
          ok: false,
          reason: "conflict",
          currentVersion: current?.version ?? existing.version,
        };
      }
      const grant = await repository.findGrant(grantId);
      return { ok: true, grant: grant! };
    },

    async executeOperation({ principal, operationId, input }) {
      const definition = registry.get(operationId);
      if (!definition) {
        return { ok: false, reason: "unknown-operation" };
      }
      const parsed = definition.input.safeParse(input);
      if (!parsed.success) {
        return { ok: false, reason: "invalid-input" };
      }
      if (definition.authorityClass === "system-only") {
        return {
          ok: false,
          reason: "forbidden",
          authorityClass: definition.authorityClass,
        };
      }

      if (principal.kind === "human") {
        if (definition.authorityClass === "agent-owned") {
          return {
            ok: false,
            reason: "forbidden",
            authorityClass: definition.authorityClass,
          };
        }
        const outcome = await runner.run((ctx) =>
          runHandler(ctx, operationId, parsed.data, principal.sessionId),
        );
        return mapOutcome(outcome);
      }

      // Agent principal: the grant is the only source of authority.
      const grant = await validateAgentGrant(principal, operationId);
      if (!grant) {
        return { ok: false, reason: "grant-invalid" };
      }

      if (definition.authorityClass === "human-required") {
        // AC2: never execute — create the typed proposal. The CAS version
        // comes from the validated input (human-required ⇒ idempotency cas,
        // enforced by the registry).
        const expectedVersion = (parsed.data as { expectedVersion?: unknown })
          .expectedVersion;
        if (
          typeof expectedVersion !== "number" ||
          !Number.isInteger(expectedVersion) ||
          expectedVersion < 1
        ) {
          return { ok: false, reason: "invalid-input" };
        }
        const createdAt = now();
        const proposal: HumanProposalRecord = {
          id: createId(),
          operationId,
          projectId: principal.projectId,
          conversationId: principal.conversationId,
          grantId: grant.id,
          grantVersion: grant.version,
          proposerRole: principal.role,
          payload: parsed.data as Record<string, unknown>,
          digest: digestCanonicalPayload(parsed.data),
          expectedVersion,
          status: "pending",
          createdAt,
          expiresAt: new Date(createdAt.getTime() + proposalTtlMs),
          decidedAt: null,
          decidedBySessionId: null,
          decisionReason: null,
        };
        await runner.run(async ({ exec, emit }) => {
          await repository.insertProposal(exec, proposal);
          await emit({
            eventType: AUTHORITY_EVENT_TYPES.humanProposalCreated,
            payload: {
              proposalId: proposal.id,
              operationId: proposal.operationId,
              projectId: proposal.projectId,
              conversationId: proposal.conversationId,
              proposerRole: proposal.proposerRole,
              digest: proposal.digest,
              expectedVersion: proposal.expectedVersion,
              expiresAt: proposal.expiresAt.toISOString(),
            },
          });
        });
        return { ok: true, kind: "proposal-created", proposal };
      }

      if (definition.authorityClass === "agent-owned") {
        const outcome = await runner.run((ctx) =>
          runHandler(ctx, operationId, parsed.data, null),
        );
        return mapOutcome(outcome);
      }

      // delegable with a valid grant.
      const outcome = await runner.run((ctx) =>
        runHandler(ctx, operationId, parsed.data, null),
      );
      return mapOutcome(outcome);
    },

    async listProposals(filter) {
      return repository.listProposals(filter);
    },

    async getProposalDetail(proposalId) {
      const found = await repository.findProposal(proposalId);
      if (!found) {
        return { ok: false, reason: "not-found" };
      }
      let proposal = found;
      if (proposal.status === "pending" && proposal.expiresAt <= now()) {
        proposal = await expireProposal(proposal, "ttl");
      }
      const definition = registry.get(proposal.operationId);
      const descriptor = definition
        ? registry.describe(definition.id)
        : undefined;
      if (!definition || !descriptor) {
        throw new Error(
          `proposal ${proposal.id} references unknown operation ${proposal.operationId}`,
        );
      }
      const handler = handlers.get(proposal.operationId);
      const current = handler?.readCurrentState
        ? await handler.readCurrentState(proposal.payload)
        : null;
      const proposedDocument = definition.extractDocument
        ? definition.extractDocument(proposal.payload)
        : proposal.payload;
      return {
        ok: true,
        proposal,
        operation: descriptor,
        currentVersion: current?.version ?? null,
        currentDocument: current?.document ?? null,
        proposedDocument,
      };
    },

    async confirmProposal(input) {
      const decidedAt = now();
      return runner.run(async ({ exec, emit }) => {
        const proposal = await repository.lockProposal(exec, input.proposalId);
        if (!proposal) {
          return { ok: false, reason: "not-found" } as const;
        }
        if (proposal.status !== "pending") {
          return {
            ok: false,
            reason: "not-pending",
            currentStatus: proposal.status,
          } as const;
        }
        if (proposal.expiresAt <= decidedAt) {
          const expired = await transitionLocked(exec, emit, proposal, {
            status: "expired",
            decidedAt,
            decidedBySessionId: null,
            decisionReason: null,
          });
          return {
            ok: false,
            reason: "not-pending",
            currentStatus: expired.status,
          } as const;
        }
        // Integrity: the stored payload must still hash to the stored digest
        // (tamper detection), and the human must confirm EXACTLY that digest
        // and version — no wildcards, no future payloads.
        if (digestCanonicalPayload(proposal.payload) !== proposal.digest) {
          throw new Error(
            `proposal ${proposal.id} payload does not match its stored digest`,
          );
        }
        if (
          input.digest !== proposal.digest ||
          input.expectedVersion !== proposal.expectedVersion
        ) {
          return { ok: false, reason: "digest-mismatch" } as const;
        }
        const grant = await repository.findGrant(proposal.grantId);
        if (
          !grantValidity(grant) ||
          grant!.version !== proposal.grantVersion ||
          !grant!.operationIds.includes(proposal.operationId)
        ) {
          return { ok: false, reason: "grant-invalid" } as const;
        }
        const outcome = await runHandler(
          { exec, emit },
          proposal.operationId,
          proposal.payload,
          input.humanSessionId,
        );
        if (!outcome.ok && outcome.reason === "stale") {
          await transitionLocked(exec, emit, proposal, {
            status: "expired",
            decidedAt,
            decidedBySessionId: null,
            decisionReason: null,
            expiryCause: "stale-version",
          });
          return {
            ok: false,
            reason: "stale",
            currentVersion: outcome.currentVersion,
            currentDigest: outcome.currentDigest,
          } as const;
        }
        if (!outcome.ok) {
          return { ok: false, reason: "target-not-found" } as const;
        }
        const confirmed = await transitionLocked(exec, emit, proposal, {
          status: "confirmed",
          decidedAt,
          decidedBySessionId: input.humanSessionId,
          decisionReason: null,
        });
        const receipt: HumanProposalReceipt = {
          receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
          proposalId: proposal.id,
          operationId: proposal.operationId,
          digest: proposal.digest,
          proposer: {
            principal: "agent",
            role: proposal.proposerRole,
            conversationId: proposal.conversationId,
            grantId: proposal.grantId,
          },
          confirmer: {
            principal: "human",
            sessionId: input.humanSessionId,
          },
          confirmedAt: decidedAt.toISOString(),
        };
        await emit({
          eventType: AUTHORITY_EVENT_TYPES.humanProposalConfirmed,
          payload: {
            proposalId: proposal.id,
            operationId: proposal.operationId,
            projectId: proposal.projectId,
            digest: proposal.digest,
            proposerRole: proposal.proposerRole,
            conversationId: proposal.conversationId,
            grantId: proposal.grantId,
            confirmedBySessionId: input.humanSessionId,
            confirmedAt: decidedAt.toISOString(),
          },
        });
        return { ok: true, proposal: confirmed, receipt } as const;
      });
    },

    async rejectProposal(input) {
      const decidedAt = now();
      return runner.run(async ({ exec, emit }) => {
        const proposal = await repository.lockProposal(exec, input.proposalId);
        if (!proposal) {
          return { ok: false, reason: "not-found" } as const;
        }
        if (proposal.status !== "pending") {
          return {
            ok: false,
            reason: "not-pending",
            currentStatus: proposal.status,
          } as const;
        }
        if (proposal.expiresAt <= decidedAt) {
          const expired = await transitionLocked(exec, emit, proposal, {
            status: "expired",
            decidedAt,
            decidedBySessionId: null,
            decisionReason: null,
          });
          return {
            ok: false,
            reason: "not-pending",
            currentStatus: expired.status,
          } as const;
        }
        const rejected = await transitionLocked(exec, emit, proposal, {
          status: "rejected",
          decidedAt,
          decidedBySessionId: input.humanSessionId,
          decisionReason: input.reason ?? null,
        });
        await emit({
          eventType: AUTHORITY_EVENT_TYPES.humanProposalRejected,
          payload: {
            proposalId: proposal.id,
            operationId: proposal.operationId,
            rejectedBySessionId: input.humanSessionId,
            rejectedAt: decidedAt.toISOString(),
          },
        });
        return { ok: true, proposal: rejected } as const;
      });
    },
  };

  // Transitions a locked proposal and emits the expiry event when the target
  // state is expired. Returns the updated record.
  async function transitionLocked(
    exec: AuthorityExecutorHandle,
    emit: (event: MutationAndEvent) => Promise<void>,
    proposal: HumanProposalRecord,
    decision: {
      status: HumanProposalStatus;
      decidedAt: Date;
      decidedBySessionId: string | null;
      decisionReason: string | null;
      expiryCause?: "ttl" | "stale-version";
    },
  ): Promise<HumanProposalRecord> {
    await repository.updateProposalDecision(exec, {
      id: proposal.id,
      status: decision.status,
      decidedAt: decision.decidedAt,
      decidedBySessionId: decision.decidedBySessionId,
      decisionReason: decision.decisionReason,
    });
    if (decision.status === "expired") {
      await emit({
        eventType: AUTHORITY_EVENT_TYPES.humanProposalExpired,
        payload: {
          proposalId: proposal.id,
          operationId: proposal.operationId,
          expiredAt: decision.decidedAt.toISOString(),
          cause: decision.expiryCause ?? "ttl",
        },
      });
    }
    return {
      ...proposal,
      status: decision.status,
      decidedAt: decision.decidedAt,
      decidedBySessionId: decision.decidedBySessionId,
      decisionReason: decision.decisionReason,
    };
  }

  async function expireProposal(
    proposal: HumanProposalRecord,
    cause: "ttl" | "stale-version",
  ): Promise<HumanProposalRecord> {
    return runner.run(async ({ exec, emit }) => {
      const locked = await repository.lockProposal(exec, proposal.id);
      if (!locked || locked.status !== "pending") {
        return locked ?? proposal;
      }
      const decidedAt = now();
      await repository.updateProposalDecision(exec, {
        id: proposal.id,
        status: "expired",
        decidedAt,
        decidedBySessionId: null,
        decisionReason: null,
      });
      await emit({
        eventType: AUTHORITY_EVENT_TYPES.humanProposalExpired,
        payload: {
          proposalId: proposal.id,
          operationId: proposal.operationId,
          expiredAt: decidedAt.toISOString(),
          cause,
        },
      });
      return {
        ...locked,
        status: "expired" as const,
        decidedAt,
        decidedBySessionId: null,
        decisionReason: null,
      };
    });
  }
}
