import type { HumanSessionRecord } from "../domain/session.js";
import type { IdentityRepository } from "./identity-service.js";

// In-memory IdentityRepository adapter. It mirrors the Postgres adapter's
// transactional semantics (one active bootstrap, atomic redeem) so the
// application service and the HTTP plugin can be tested without a database.
// It holds state in process memory only and is not a production store.
export interface InMemoryIdentityRepository extends IdentityRepository {
  dumpRows(): readonly HumanSessionRecord[];
}

export function createInMemoryIdentityRepository(): InMemoryIdentityRepository {
  const rows: HumanSessionRecord[] = [];

  function isActiveBootstrap(row: HumanSessionRecord): boolean {
    return row.kind === "bootstrap" && row.consumedAt === null;
  }

  return {
    dumpRows: () => [...rows],

    async ensureActiveBootstrap(record) {
      const existing = rows.find(
        (row) => row.kind === "bootstrap" && row.tokenHash === record.tokenHash,
      );
      if (existing) {
        return "unchanged";
      }
      for (let i = 0; i < rows.length; i++) {
        if (isActiveBootstrap(rows[i]!)) {
          rows[i] = { ...rows[i]!, consumedAt: record.createdAt };
        }
      }
      rows.push(record);
      return "provisioned";
    },

    async redeemBootstrap({ tokenHash, consumedAt, session }) {
      const index = rows.findIndex(
        (row) => isActiveBootstrap(row) && row.tokenHash === tokenHash,
      );
      if (index === -1) {
        return false;
      }
      rows[index] = { ...rows[index]!, consumedAt };
      rows.push(session);
      return true;
    },

    async findSessionByTokenHash(tokenHash) {
      return (
        rows.find(
          (row) => row.kind === "session" && row.tokenHash === tokenHash,
        ) ?? null
      );
    },

    async revokeSession(id, revokedAt) {
      const index = rows.findIndex((row) => row.id === id);
      if (index !== -1) {
        rows[index] = { ...rows[index]!, revokedAt };
      }
    },
  };
}
