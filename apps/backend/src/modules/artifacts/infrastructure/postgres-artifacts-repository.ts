import { sql } from "kysely";

import type {
  ArtifactRecord,
  ArtifactsRepository,
  CreateArtifactInput,
} from "../application/artifacts-service.js";
import type { ArtifactsDatabase } from "./artifacts-database.js";

// Postgres-backed artifacts repository (PKG-200). Append-only: only insert
// and select operations — no update, no delete. The DB trigger enforces
// immutability at the storage layer (AC2).

function rowToRecord(row: {
  id: string;
  kind: string;
  schema_version: string;
  value: unknown;
  digest: string;
  producer_principal: string;
  producer_attempt_id: string;
  parent_artifact_ids: unknown;
  project_id: string;
  intent_version: number;
  intent_digest: string;
  created_at: Date;
}): ArtifactRecord {
  return {
    id: row.id,
    kind: row.kind,
    schemaVersion: row.schema_version,
    value: row.value,
    digest: row.digest,
    producerPrincipal: row.producer_principal,
    producerAttemptId: row.producer_attempt_id,
    parentArtifactIds: (row.parent_artifact_ids as string[]) ?? [],
    projectId: row.project_id,
    intentVersion: row.intent_version,
    intentDigest: row.intent_digest,
    createdAt: row.created_at,
  };
}

export function createPostgresArtifactsRepository(
  db: ArtifactsDatabase,
): ArtifactsRepository {
  return {
    async insert(
      input: CreateArtifactInput & {
        id: string;
        digest: string;
        createdAt: Date;
      },
    ): Promise<ArtifactRecord> {
      const row = await db
        .insertInto("artifacts")
        .values({
          id: input.id,
          kind: input.kind,
          schema_version: input.schemaVersion,
          value: JSON.stringify(input.value),
          digest: input.digest,
          producer_principal: input.producerPrincipal,
          producer_attempt_id: input.producerAttemptId,
          // PKG-209 fix: the JSON.stringify(...)::uuid[] form this used to
          // build is not a valid Postgres array literal (it's JSON syntax,
          // e.g. ["a","b"], not Postgres's {a,b}) — it happened to never be
          // exercised against real Postgres before (PKG-200's own PG
          // integration test only ever inserted an EMPTY parentArtifactIds
          // array). Surfaced by PKG-209's restart-matrix tests, the first
          // real-Postgres callers with non-empty lineage (refuter/decision
          // artifacts referencing their parent). `sql.join` inside
          // `ARRAY[...]` parameterizes each id individually — valid syntax,
          // no manual literal construction.
          parent_artifact_ids:
            input.parentArtifactIds.length > 0
              ? sql`ARRAY[${sql.join(input.parentArtifactIds)}]::uuid[]`
              : sql`'{}'::uuid[]`,
          project_id: input.projectId,
          intent_version: input.intentVersion,
          intent_digest: input.intentDigest,
          created_at: input.createdAt,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return rowToRecord(row);
    },

    async findById(id: string): Promise<ArtifactRecord | undefined> {
      const row = await db
        .selectFrom("artifacts")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? rowToRecord(row) : undefined;
    },

    async findByIds(ids: readonly string[]): Promise<ArtifactRecord[]> {
      if (ids.length === 0) return [];
      const rows = await db
        .selectFrom("artifacts")
        .selectAll()
        .where("id", "in", ids as string[])
        .execute();
      return rows.map(rowToRecord);
    },

    async listByProject(projectId: string): Promise<ArtifactRecord[]> {
      const rows = await db
        .selectFrom("artifacts")
        .selectAll()
        .where("project_id", "=", projectId)
        .orderBy("created_at", "asc")
        .execute();
      return rows.map(rowToRecord);
    },
  };
}
