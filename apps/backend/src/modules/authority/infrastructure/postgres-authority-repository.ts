import type {
  AgentRole,
  HumanProposalStatus,
} from "@sv-playbook/contracts/authority";

import type { Database } from "../../../platform/postgres/connection.js";
import type {
  AuthorityRepository,
  DelegationGrantRecord,
  HumanProposalRecord,
} from "../application/authority-service.js";
import type {
  AuthorityDbExecutor,
  DelegationGrantsTable,
  HumanProposalsTable,
} from "./authority-database.js";

// Postgres adapter for the authority repository port (PKG-100). Writes that
// must be atomic with events arrive on the caller's transaction (the opaque
// executor); the revoke CAS is a single conditional UPDATE whose row lock
// serializes concurrent revocations; lockProposal takes FOR UPDATE so a
// confirmation and a rejection can never both win.

function toGrant(row: DelegationGrantsTable): DelegationGrantRecord {
  return {
    id: row.id,
    humanSessionId: row.human_session_id,
    projectId: row.project_id,
    conversationId: row.conversation_id,
    role: row.role as AgentRole,
    operationIds: row.operation_ids,
    version: row.version,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

function toProposal(row: HumanProposalsTable): HumanProposalRecord {
  return {
    id: row.id,
    operationId: row.operation_id,
    projectId: row.project_id,
    conversationId: row.conversation_id,
    grantId: row.grant_id,
    grantVersion: row.grant_version,
    proposerRole: row.proposer_role as AgentRole,
    payload: row.payload as Record<string, unknown>,
    digest: row.digest,
    expectedVersion: row.expected_version,
    status: row.status as HumanProposalStatus,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    decidedBySessionId: row.decided_by_session_id,
    decisionReason: row.decision_reason,
  };
}

export function createPostgresAuthorityRepository(
  db: Database,
): AuthorityRepository {
  return {
    async insertGrant(exec, grant) {
      const trx = exec as AuthorityDbExecutor;
      await trx
        .insertInto("delegation_grants")
        .values({
          id: grant.id,
          human_session_id: grant.humanSessionId,
          project_id: grant.projectId,
          conversation_id: grant.conversationId,
          role: grant.role,
          operation_ids: [...grant.operationIds],
          version: grant.version,
          created_at: grant.createdAt,
          expires_at: grant.expiresAt,
          revoked_at: grant.revokedAt,
        })
        .execute();
    },

    async findGrant(id) {
      const row = await db
        .selectFrom("delegation_grants")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toGrant(row) : null;
    },

    async revokeGrant(exec, input) {
      const trx = exec as AuthorityDbExecutor;
      // The CAS: revoke only a live grant at the expected version.
      const result = await trx
        .updateTable("delegation_grants")
        .set({ version: input.newVersion, revoked_at: input.revokedAt })
        .where("id", "=", input.id)
        .where("version", "=", input.expectedVersion)
        .where("revoked_at", "is", null)
        .executeTakeFirst();
      return result.numUpdatedRows === 1n;
    },

    async insertProposal(exec, proposal) {
      const trx = exec as AuthorityDbExecutor;
      await trx
        .insertInto("human_proposals")
        .values({
          id: proposal.id,
          operation_id: proposal.operationId,
          project_id: proposal.projectId,
          conversation_id: proposal.conversationId,
          grant_id: proposal.grantId,
          grant_version: proposal.grantVersion,
          proposer_role: proposal.proposerRole,
          payload: JSON.stringify(proposal.payload),
          digest: proposal.digest,
          expected_version: proposal.expectedVersion,
          status: proposal.status,
          created_at: proposal.createdAt,
          expires_at: proposal.expiresAt,
          decided_at: proposal.decidedAt,
          decided_by_session_id: proposal.decidedBySessionId,
          decision_reason: proposal.decisionReason,
        })
        .execute();
    },

    async findProposal(id) {
      const row = await db
        .selectFrom("human_proposals")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toProposal(row) : null;
    },

    async lockProposal(exec, id) {
      const trx = exec as AuthorityDbExecutor;
      const row = await trx
        .selectFrom("human_proposals")
        .selectAll()
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      return row ? toProposal(row) : null;
    },

    async updateProposalDecision(exec, input) {
      const trx = exec as AuthorityDbExecutor;
      await trx
        .updateTable("human_proposals")
        .set({
          status: input.status,
          decided_at: input.decidedAt,
          decided_by_session_id: input.decidedBySessionId,
          decision_reason: input.decisionReason,
        })
        .where("id", "=", input.id)
        .execute();
    },

    async listProposals(filter) {
      let query = db.selectFrom("human_proposals").selectAll();
      if (filter.status !== undefined) {
        query = query.where("status", "=", filter.status);
      }
      if (filter.projectId !== undefined) {
        query = query.where("project_id", "=", filter.projectId);
      }
      const rows = await query.orderBy("created_at", "asc").execute();
      return rows.map(toProposal);
    },
  };
}
