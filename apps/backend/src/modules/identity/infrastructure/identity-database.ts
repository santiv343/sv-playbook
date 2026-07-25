import type { Kysely } from "kysely";

// The identity-owned slice of the database schema (PKG-020): the single
// authored shape of the human_sessions table, created by migration
// 010_human_sessions. The platform DatabaseSchema in
// platform/postgres/connection.ts is extended to include this table by the
// slice integration package (PKG-029), which imports HumanSessionsTable from
// here — the table shape is never re-declared.
export interface HumanSessionsTable {
  id: string;
  kind: string;
  token_hash: string;
  created_at: Date;
  expires_at: Date | null;
  consumed_at: Date | null;
  revoked_at: Date | null;
}

export interface IdentityDatabaseSchema {
  human_sessions: HumanSessionsTable;
}

export type IdentityDatabase = Kysely<IdentityDatabaseSchema>;
