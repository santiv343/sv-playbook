import type { Database } from "../../../platform/postgres/connection.js";
import type { IdentityRepository } from "../application/identity-service.js";
import type { HumanSessionRecord } from "../domain/session.js";
import type { HumanSessionsTable } from "./identity-database.js";

// Postgres adapter for the identity repository port (PKG-020). All token
// material arrives already hashed; raw tokens never reach this layer.
// Mutations that must be atomic (provision, redeem) run in one transaction.

type Row = HumanSessionsTable;

function toRecord(row: Row): HumanSessionRecord {
  return {
    id: row.id,
    kind: row.kind === "bootstrap" ? "bootstrap" : "session",
    tokenHash: row.token_hash,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    revokedAt: row.revoked_at,
  };
}

function toRow(record: HumanSessionRecord): Row {
  return {
    id: record.id,
    kind: record.kind,
    token_hash: record.tokenHash,
    created_at: record.createdAt,
    expires_at: record.expiresAt,
    consumed_at: record.consumedAt,
    revoked_at: record.revokedAt,
  };
}

// The adapter is typed on the integrated DatabaseSchema (PKG-029); it
// queries only the identity-owned human_sessions table.
export function createPostgresIdentityRepository(
  db: Database,
): IdentityRepository {
  return {
    async ensureActiveBootstrap(record) {
      return await db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom("human_sessions")
          .select("id")
          .where("kind", "=", "bootstrap")
          .where("token_hash", "=", record.tokenHash)
          .executeTakeFirst();
        if (existing) {
          return "unchanged" as const;
        }
        // Supersede any other active bootstrap (a newly configured token
        // replaces the previous one), then insert atomically. The partial
        // unique index human_sessions_single_active_bootstrap backs this.
        await trx
          .updateTable("human_sessions")
          .set({ consumed_at: record.createdAt })
          .where("kind", "=", "bootstrap")
          .where("consumed_at", "is", null)
          .execute();
        await trx.insertInto("human_sessions").values(toRow(record)).execute();
        return "provisioned" as const;
      });
    },

    async redeemBootstrap({ tokenHash, consumedAt, session }) {
      return await db.transaction().execute(async (trx) => {
        // Conditional consume: exactly one concurrent redemption can flip
        // consumed_at from NULL, so exactly one session is ever created.
        const consumed = await trx
          .updateTable("human_sessions")
          .set({ consumed_at: consumedAt })
          .where("kind", "=", "bootstrap")
          .where("token_hash", "=", tokenHash)
          .where("consumed_at", "is", null)
          .executeTakeFirst();
        if (consumed.numUpdatedRows !== 1n) {
          return false;
        }
        await trx.insertInto("human_sessions").values(toRow(session)).execute();
        return true;
      });
    },

    async findSessionByTokenHash(tokenHash) {
      const row = await db
        .selectFrom("human_sessions")
        .selectAll()
        .where("kind", "=", "session")
        .where("token_hash", "=", tokenHash)
        .executeTakeFirst();
      return row ? toRecord(row) : null;
    },

    async revokeSession(id, revokedAt) {
      await db
        .updateTable("human_sessions")
        .set({ revoked_at: revokedAt })
        .where("id", "=", id)
        .execute();
    },
  };
}
