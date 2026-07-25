import type { Kysely, Transaction } from "kysely";

// The authority-owned slice of the database schema (PKG-100): the single
// authored shape of the delegation_grants and human_proposals tables,
// created by migration 030_authority (schema manifest #6 and #7, contract
// §6). The platform DatabaseSchema in platform/postgres/connection.ts
// references these shapes — they are never re-declared elsewhere.
export interface DelegationGrantsTable {
  id: string;
  human_session_id: string;
  project_id: string;
  conversation_id: string;
  role: string;
  operation_ids: string[];
  version: number;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

export interface HumanProposalsTable {
  id: string;
  operation_id: string;
  project_id: string;
  conversation_id: string;
  grant_id: string;
  grant_version: number;
  proposer_role: string;
  payload: unknown; // jsonb: the canonical operation input
  digest: string;
  expected_version: number;
  status: string;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
  decided_by_session_id: string | null;
  decision_reason: string | null;
}

export interface AuthorityDatabaseSchema {
  delegation_grants: DelegationGrantsTable;
  human_proposals: HumanProposalsTable;
}

export type AuthorityDatabase = Kysely<AuthorityDatabaseSchema>;
export type AuthorityDbExecutor =
  | Kysely<AuthorityDatabaseSchema>
  | Transaction<AuthorityDatabaseSchema>;
