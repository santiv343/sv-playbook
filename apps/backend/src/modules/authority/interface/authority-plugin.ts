import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import {
  AUTHORITY_PROBLEM_TYPES,
  confirmHumanProposalRequestSchema,
  DIGEST_MISMATCH_RECOVERY_HINT,
  GRANT_INVALID_RECOVERY_HINT,
  humanProposalStatusSchema,
  PROPOSAL_NOT_PENDING_RECOVERY_HINT,
  rejectHumanProposalRequestSchema,
  STALE_VERSION_RECOVERY_HINT,
  type ConfirmHumanProposalResponse,
  type DigestMismatchProblem,
  type GrantInvalidProblem,
  type HumanProposal,
  type HumanProposalDetailResponse,
  type ListHumanProposalsResponse,
  type ProposalNotPendingProblem,
  type RejectHumanProposalResponse,
  type StaleVersionProblem,
} from "@sv-playbook/contracts/authority";
import type { ListOperationsResponse } from "@sv-playbook/contracts/operations";
import { PROJECTS_PROBLEM_TYPES } from "@sv-playbook/contracts/projects";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { sendProblem } from "../../../platform/http/problem.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../identity/index.js";
import type {
  AuthorityService,
  HumanProposalRecord,
} from "../application/authority-service.js";
import type { OperationRegistry } from "../application/operation-registry.js";

// HTTP adapter for the authority module (PKG-100). Self-contained plugin:
// the slice integration package registers it on the app; this package never
// touches global routes. The /api/operations projection and every policy
// decision derive from the Operation Registry/service — this adapter only
// translates transport (contract §10/§11). Every route requires a live
// human session; mutations additionally enforce the Origin allowlist.
//
// Note: agent-facing operation execution (bearer capabilities) arrives with
// PKG-104; grant create/revoke and proposal create are service-level use
// cases consumed by that package. This surface is the human side: the
// operations projection and the proposal inbox.

export interface AuthorityPluginDeps {
  readonly service: AuthorityService;
  readonly registry: OperationRegistry;
  readonly authorizer: HumanSessionAuthorizer;
  readonly allowedOrigins: readonly string[];
}

function toProposalView(proposal: HumanProposalRecord): HumanProposal {
  return {
    id: proposal.id,
    operationId: proposal.operationId,
    projectId: proposal.projectId,
    conversationId: proposal.conversationId,
    grantId: proposal.grantId,
    grantVersion: proposal.grantVersion,
    proposerRole: proposal.proposerRole,
    payload: proposal.payload,
    digest: proposal.digest,
    expectedVersion: proposal.expectedVersion,
    status: proposal.status,
    createdAt: proposal.createdAt.toISOString(),
    expiresAt: proposal.expiresAt.toISOString(),
    decidedAt: proposal.decidedAt?.toISOString() ?? null,
    decidedBySessionId: proposal.decidedBySessionId,
    decisionReason: proposal.decisionReason,
  };
}

const listQuerySchema = z.object({
  status: humanProposalStatusSchema.optional(),
  projectId: z.uuid().optional(),
});

function sendAuthProblem(
  reply: FastifyReply,
  reason: "no-session" | "session-expired",
): FastifyReply {
  const problem: AuthProblem = {
    type: AUTH_PROBLEM_TYPES.unauthenticated,
    title: "Authentication required",
    status: 401,
    reason,
    observedAt: new Date().toISOString(),
  };
  return sendProblem(reply, problem);
}

export function createAuthorityPlugin(
  deps: AuthorityPluginDeps,
): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    function isOriginAllowed(request: FastifyRequest): boolean {
      const origin = request.headers.origin;
      if (origin === undefined) {
        return true;
      }
      return deps.allowedOrigins.includes(origin);
    }

    async function requireSession(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<{ sessionId: string } | null> {
      const authorized = await deps.authorizer.authorizeSessionToken(
        readSessionTokenFromCookieHeader(request.headers.cookie),
      );
      if (!authorized.ok) {
        await sendAuthProblem(reply, authorized.reason);
        return null;
      }
      return { sessionId: authorized.session.id };
    }

    function sendInvalidRequest(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: AUTHORITY_PROBLEM_TYPES.invalidRequest,
        title: "Invalid request",
        status: 422,
        observedAt: new Date().toISOString(),
      });
    }

    function sendProposalNotFound(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: AUTHORITY_PROBLEM_TYPES.proposalNotFound,
        title: "Human proposal not found",
        status: 404,
        observedAt: new Date().toISOString(),
      });
    }

    function requireOrigin(
      request: FastifyRequest,
      reply: FastifyReply,
    ): boolean {
      if (isOriginAllowed(request)) {
        return true;
      }
      void sendProblem(reply, {
        type: AUTH_PROBLEM_TYPES.invalidOrigin,
        title: "Origin not allowed",
        status: 403,
        observedAt: new Date().toISOString(),
      });
      return false;
    }

    // The registry projection (contract §10): the SAME descriptors the
    // registry projects — MCP (PKG-104) consumes the same describeAll().
    app.get("/api/operations", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const body: ListOperationsResponse = {
        operations: deps.registry.describeAll(),
      };
      return reply.send(body);
    });

    app.get("/api/human-proposals", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const parsed = listQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        return sendInvalidRequest(reply);
      }
      const proposals = await deps.service.listProposals({
        status: parsed.data.status,
        projectId: parsed.data.projectId,
      });
      const body: ListHumanProposalsResponse = {
        proposals: proposals.map(toProposalView),
      };
      return reply.send(body);
    });

    app.get("/api/human-proposals/:proposalId", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const { proposalId } = request.params as { proposalId: string };
      const detail = await deps.service.getProposalDetail(proposalId);
      if (!detail.ok) {
        return sendProposalNotFound(reply);
      }
      const body: HumanProposalDetailResponse = {
        proposal: toProposalView(detail.proposal),
        operation: detail.operation,
        currentVersion: detail.currentVersion,
        currentDocument: detail.currentDocument,
        proposedDocument: detail.proposedDocument,
      };
      return reply.send(body);
    });

    app.post(
      "/api/human-proposals/:proposalId/confirm",
      async (request, reply) => {
        if (!requireOrigin(request, reply)) {
          return reply;
        }
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { proposalId } = request.params as { proposalId: string };
        const parsed = confirmHumanProposalRequestSchema.safeParse(
          request.body,
        );
        if (!parsed.success) {
          return sendInvalidRequest(reply);
        }
        const confirmed = await deps.service.confirmProposal({
          proposalId,
          digest: parsed.data.digest,
          expectedVersion: parsed.data.expectedVersion,
          humanSessionId: session.sessionId,
        });
        if (!confirmed.ok) {
          switch (confirmed.reason) {
            case "not-found":
              return sendProposalNotFound(reply);
            case "not-pending": {
              const problem: ProposalNotPendingProblem = {
                type: AUTHORITY_PROBLEM_TYPES.proposalNotPending,
                title: "Human proposal is not pending",
                status: 409,
                detail: `The proposal is ${confirmed.currentStatus}.`,
                currentStatus: confirmed.currentStatus,
                recoveryHint: PROPOSAL_NOT_PENDING_RECOVERY_HINT,
                observedAt: new Date().toISOString(),
              };
              return sendProblem(reply, problem);
            }
            case "digest-mismatch": {
              const problem: DigestMismatchProblem = {
                type: AUTHORITY_PROBLEM_TYPES.digestMismatch,
                title: "Digest mismatch",
                status: 409,
                detail:
                  "The presented digest or version does not match the proposal exactly. Nothing was executed.",
                recoveryHint: DIGEST_MISMATCH_RECOVERY_HINT,
                observedAt: new Date().toISOString(),
              };
              return sendProblem(reply, problem);
            }
            case "grant-invalid": {
              const problem: GrantInvalidProblem = {
                type: AUTHORITY_PROBLEM_TYPES.grantInvalid,
                title: "Delegation grant is no longer valid",
                status: 409,
                detail:
                  "The grant behind this proposal was revoked or expired. Nothing was executed.",
                recoveryHint: GRANT_INVALID_RECOVERY_HINT,
                observedAt: new Date().toISOString(),
              };
              return sendProblem(reply, problem);
            }
            case "stale": {
              const problem: StaleVersionProblem = {
                type: AUTHORITY_PROBLEM_TYPES.staleVersion,
                title: "Proposal is stale",
                status: 409,
                detail:
                  "The target version moved after the proposal was created. The proposal is expired and nothing was executed.",
                currentVersion: confirmed.currentVersion,
                recoveryHint: STALE_VERSION_RECOVERY_HINT,
                observedAt: new Date().toISOString(),
              };
              return sendProblem(reply, problem);
            }
            case "target-not-found":
              return sendProblem(reply, {
                type: PROJECTS_PROBLEM_TYPES.projectNotFound,
                title: "Project not found",
                status: 404,
                observedAt: new Date().toISOString(),
              });
          }
        }
        const body: ConfirmHumanProposalResponse = {
          proposal: toProposalView(confirmed.proposal),
          receipt: confirmed.receipt,
        };
        return reply.send(body);
      },
    );

    app.post(
      "/api/human-proposals/:proposalId/reject",
      async (request, reply) => {
        if (!requireOrigin(request, reply)) {
          return reply;
        }
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { proposalId } = request.params as { proposalId: string };
        const parsed = rejectHumanProposalRequestSchema.safeParse(
          request.body ?? {},
        );
        if (!parsed.success) {
          return sendInvalidRequest(reply);
        }
        const rejected = await deps.service.rejectProposal({
          proposalId,
          humanSessionId: session.sessionId,
          reason: parsed.data.reason,
        });
        if (!rejected.ok) {
          if (rejected.reason === "not-found") {
            return sendProposalNotFound(reply);
          }
          const problem: ProposalNotPendingProblem = {
            type: AUTHORITY_PROBLEM_TYPES.proposalNotPending,
            title: "Human proposal is not pending",
            status: 409,
            detail: `The proposal is ${rejected.currentStatus}.`,
            currentStatus: rejected.currentStatus,
            recoveryHint: PROPOSAL_NOT_PENDING_RECOVERY_HINT,
            observedAt: new Date().toISOString(),
          };
          return sendProblem(reply, problem);
        }
        const body: RejectHumanProposalResponse = {
          proposal: toProposalView(rejected.proposal),
        };
        return reply.send(body);
      },
    );
  };
  return plugin;
}
