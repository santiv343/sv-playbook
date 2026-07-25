import { randomUUID } from "node:crypto";

import { sql, type Kysely } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import type { HumanSessionRecord } from "../domain/session.js";
import { hashToken } from "../domain/tokens.js";
import type { IdentityDatabaseSchema } from "./identity-database.js";
import { createPostgresIdentityRepository } from "./postgres-identity-repository.js";

// PKG-029 extends the platform DatabaseSchema with HumanSessionsTable (the
// identity-owned slice); until then this cast is the documented seam.
function asIdentityDb(db: Database): Kysely<IdentityDatabaseSchema> {
  return db as unknown as Kysely<IdentityDatabaseSchema>;
}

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

function bootstrapRecord(tokenHash: string): HumanSessionRecord {
  return {
    id: randomUUID(),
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
  expiresAt: Date,
): HumanSessionRecord {
  return {
    id: randomUUID(),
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
      const repo = createPostgresIdentityRepository(asIdentityDb(db));
      const hash = hashToken("token-one-with-enough-entropy-0123456789");
      expect(await repo.ensureActiveBootstrap(bootstrapRecord(hash))).toBe(
        "provisioned",
      );
      // Same hash again: no-op (restart-safe).
      expect(await repo.ensureActiveBootstrap(bootstrapRecord(hash))).toBe(
        "unchanged",
      );

      const other = hashToken("token-two-with-enough-entropy-0123456789");
      expect(await repo.ensureActiveBootstrap(bootstrapRecord(other))).toBe(
        "provisioned",
      );
      // The previous token is superseded and cannot be redeemed.
      const redeemOld = await repo.redeemBootstrap({
        tokenHash: hash,
        consumedAt: new Date(),
        session: sessionRecord(
          hashToken("s-x"),
          new Date(Date.now() + 1000),
        ),
      });
      expect(redeemOld).toBe(false);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("redeems exactly once even under concurrent redemption (AC1)", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const repo = createPostgresIdentityRepository(asIdentityDb(db));
      const hash = hashToken("token-race-with-enough-entropy-0123456789");
      await repo.ensureActiveBootstrap(bootstrapRecord(hash));

      const makeInput = (suffix: string) => ({
        tokenHash: hash,
        consumedAt: new Date(),
        session: sessionRecord(
          hashToken(`session-${suffix}`),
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
    const durableSession = sessionRecord(
      sessionHash,
      new Date(Date.now() + 60_000),
    );
    try {
      const repo1 = createPostgresIdentityRepository(asIdentityDb(db1));
      const hash = hashToken("token-durable-with-enough-entropy-0123456");
      await repo1.ensureActiveBootstrap(bootstrapRecord(hash));
      const redeemed = await repo1.redeemBootstrap({
        tokenHash: hash,
        consumedAt: new Date(),
        session: durableSession,
      });
      expect(redeemed).toBe(true);
    } finally {
      await destroyDatabase(db1);
    }

    // A brand-new connection (what a restarted backend gets) sees the same
    // durable state: session retrievable, bootstrap token consumed.
    const db2 = createDatabase(FILE_URL!);
    try {
      const repo2 = createPostgresIdentityRepository(asIdentityDb(db2));
      const found = await repo2.findSessionByTokenHash(sessionHash);
      expect(found?.id).toBe(durableSession.id);
      expect(found?.revokedAt).toBeNull();

      await repo2.revokeSession(durableSession.id, new Date());
      const revoked = await repo2.findSessionByTokenHash(sessionHash);
      expect(revoked?.revokedAt).not.toBeNull();

      const replay = await repo2.redeemBootstrap({
        tokenHash: hashToken("token-durable-with-enough-entropy-0123456"),
        consumedAt: new Date(),
        session: sessionRecord(
          hashToken("session-late"),
          new Date(Date.now() + 60_000),
        ),
      });
      expect(replay).toBe(false);
    } finally {
      await destroyDatabase(db2);
    }
  });
});
