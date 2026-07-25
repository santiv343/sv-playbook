import type { Kysely, Transaction } from "kysely";

// The artifacts-owned slice of the database schema (PKG-200): the single
// authored shape of the artifacts table, created by migration 060_artifacts
// (schema manifest #13, contract §6). The platform DatabaseSchema in
// platform/postgres/connection.ts references this shape.
export interface ArtifactsTable {
  id: string;
  kind: string;
  schema_version: string;
  value: unknown; // jsonb
  digest: string;
  producer_principal: string;
  producer_attempt_id: string;
  parent_artifact_ids: string[]; // uuid[]
  project_id: string;
  intent_version: number;
  intent_digest: string;
  created_at: Date;
}

export interface ArtifactsDatabaseSchema {
  artifacts: ArtifactsTable;
}

export type ArtifactsDatabase = Kysely<ArtifactsDatabaseSchema>;
export type ArtifactsExecutor =
  | Kysely<ArtifactsDatabaseSchema>
  | Transaction<ArtifactsDatabaseSchema>;
