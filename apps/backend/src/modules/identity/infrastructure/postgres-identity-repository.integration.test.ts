import { sql, type Kysely } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, destroyDatabase } from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import type { HumanSessionRecord } from "../domain/session.js";
import { hashToken } from "../domain/tokens.js";
import type { IdentityDatabaseSchema } from "./identity-database.js";
import { createPostgresIdentityRepository } from "./postgres-identity-repository.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_identity_repo`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function bootstrapRecord(tokenHash: string, id: string): HumanSessionRecord {
  return {
    id,
    kind: "bootstrap",
    tokenHash,
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    expiresAt: null,
    consumedAt: null,
    revokedAt: null,
  };
}

function sessionRecord(
  tokenHash: string,
  id: string,
  expiresAt: Date,
): HumanSessionRecord {
  return {
    id,
    kind: "session",
    tokenHash,
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    expiresAt,
    consumedAt: null,
    revokedAt: null,
  };
}

describe.runIf(FILE_URL)("postgres identity repository (integration)", () => {
  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    const db = createDatabase(FILE_URL!);
    const result = await migrateToLatest(db);
    await destroyDatabase(db);
    expect(result.ok).toBe(true);
  });

  afterAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it("migration 010 creates human_sessions with its constraints", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const columns = await sql<{ column_name: string }>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'human_sessions'
        ORDER BY column_name
      `.execute(db);
      expect(columns.rows.map((r) => r.column_name)).toEqual([
        "consumed_at",
        "created_at",
        "expires_at",
        "id",
        "kind",
        "revoked_at",
        "token_hash",
      ]);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("provisions idempotently and supersedes on a new token", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const repo = createPostgresIdentityRepository(
        db as unknown as Kysely<IdentityDatabaseSchema>,
      );
      const hash = hashToken("token-one-with-enough-entropy-0123456789");
      expect(await repo.ensureActiveBootstrap(bootstrapRecord(hash, "b-1"))).toBe(
        "provisioned",
      );
      // Same hash again: no-op (restart-safe).
      expect(await repo.ensureActiveBootstrap(bootstrapRecord(hash, "b-2"))).toBe(
        "unchanged",
      );

      const other = hashToken("token-two-with-enough-entropy-0123456789");
      expect(
        await repo.ensureActiveBootstrap(bootstrapRecord(other, "b-3")),
      ).toBe("provisioned");
      // The previous token is superseded and cannot be redeemed.
      const redeemOld = await repo.redeemBootstrap({
        tokenHash: hash,
        consumedAt: new Date(),
        session: sessionRecord(hashToken("s-x"), "s-x", new Date(Date.now() + 1000)),
      });
      expect(redeemOld).toBe(false);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("redeems exactly once even under concurrent redemption (AC1)", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const repo = createPostgresIdentityRepository(
        db as unknown as Kysely<IdentityDatabaseSchema>,
      );
      const hash = hashToken("token-race-with-enough-entropy-0123456789");
      await repo.ensureActiveBootstrap(bootstrapRecord(hash, "b-race"));

      const makeInput = (suffix: string) => ({
        tokenHash: hash,
        consumedAt: new Date(),
        session: sessionRecord(
          hashToken(`session-${suffix}`),
          `s-${suffix}`,
          new Date(Date.now() + 60_000),
        ),
      });
      const [first, second] = await Promise.all([
        repo.redeemBootstrap(makeInput("a")),
        repo.redeemBootstrap(makeInput("b")),
      ]);
      expect([first, second].sort()).toEqual([false, true]);

      const sessions = await sql<{ count: string }>`
        SELECT count(*)::text AS count FROM human_sessions WHERE kind = 'session'
      `.execute(db);
      expect(sessions.rows[0]!.count).toBe("1");
    } finally {
      await destroyDatabase(db);
    }
  });

  it("persists revocation and lookup across connections (AC6 durability)", async () => {
    const db1 = createDatabase(FILE_URL!);
    const sessionHash = hashToken("session-durable-token-0123456789abcdef");
    try {
      const repo1 = createPostgresIdentityRepository(
        db1 as unknown as Kysely<IdentityDatabaseSchema>,
      );
      const hash = hashToken("token-durable-with-enough-entropy-0123456");
      await repo1.ensureActiveBootstrap(bootstrapRecord(hash, "b-durable"));
      const redeemed = await repo1.redeemBootstrap({
        tokenHash: hash,
        consumedAt: new Date(),
        session: sessionRecord(
          sessionHash,
          "s-durable",
          new Date(Date.now() + 60_000),
        ),
      });
      expect(redeemed).toBe(true);
    } finally {
      await destroyDatabase(db1);
    }

    // A brand-new connection (what a restarted backend gets) sees the same
    // durable state: session retrievable, bootstrap token consumed.
    const db2 = createDatabase(FILE_URL!);
    try {
      const repo2 = createPostgresIdentityRepository(
        db2 as unknown as Kysely<IdentityDatabaseSchema>,
      );
      const found = await repo2.findSessionByTokenHash(sessionHash);
      expect(found?.id).toBe("s-durable");
      expect(found?.revokedAt).toBeNull();

      await repo2.revokeSession("s-durable", new Date());
      const revoked = await repo2.findSessionByTokenHash(sessionHash);
      expect(revoked?.revokedAt).not.toBeNull();

      const replay = await repo2.redeemBootstrap({
        tokenHash: hashToken("token-durable-with-enough-entropy-0123456"),
        consumedAt: new Date(),
        session: sessionRecord(
          hashToken("session-late"),
          "s-late",
          new Date(Date.now() + 60_000),
        ),
      });
      expect(replay).toBe(false);
    } finally {
      await destroyDatabase(db2);
    }
  });
});
