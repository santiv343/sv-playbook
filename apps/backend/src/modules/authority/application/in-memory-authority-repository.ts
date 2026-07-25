import type {
  AuthorityRepository,
  DelegationGrantRecord,
  HumanProposalRecord,
} from "./authority-service.js";

// In-memory adapter for the authority repository port (unit tests). Mirrors
// the Postgres adapter's CAS semantics: revoke wins only on an exact version
// match against a live grant, and lockProposal returns the row (the
// in-memory store is single-threaded, so the lock is trivially held).
export function createInMemoryAuthorityRepository(): AuthorityRepository {
  const grants = new Map<string, DelegationGrantRecord>();
  const proposals = new Map<string, HumanProposalRecord>();

  return {
    async insertGrant(_exec, grant) {
      grants.set(grant.id, grant);
    },

    async findGrant(id) {
      return grants.get(id) ?? null;
    },

    async revokeGrant(_exec, input) {
      const grant = grants.get(input.id);
      if (
        !grant ||
        grant.version !== input.expectedVersion ||
        grant.revokedAt !== null
      ) {
        return false;
      }
      grants.set(input.id, {
        ...grant,
        version: input.newVersion,
        revokedAt: input.revokedAt,
      });
      return true;
    },

    async insertProposal(_exec, proposal) {
      proposals.set(proposal.id, proposal);
    },

    async findProposal(id) {
      return proposals.get(id) ?? null;
    },

    async lockProposal(_exec, id) {
      return proposals.get(id) ?? null;
    },

    async updateProposalDecision(_exec, input) {
      const proposal = proposals.get(input.id);
      if (!proposal) {
        throw new Error(`proposal ${input.id} disappeared during decision`);
      }
      proposals.set(input.id, {
        ...proposal,
        status: input.status,
        decidedAt: input.decidedAt,
        decidedBySessionId: input.decidedBySessionId,
        decisionReason: input.decisionReason,
      });
    },

    async listProposals(filter) {
      return [...proposals.values()]
        .filter(
          (proposal) =>
            (filter.status === undefined ||
              proposal.status === filter.status) &&
            (filter.projectId === undefined ||
              proposal.projectId === filter.projectId),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },
  };
}
