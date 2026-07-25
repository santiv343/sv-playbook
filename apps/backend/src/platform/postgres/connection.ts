import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";

// Empty on purpose: PKG-010 creates no application tables. Each feature
// package extends this schema with the tables it owns (contract §6 budget).
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface DatabaseSchema {}

export type Database = Kysely<DatabaseSchema>;

// Short connect timeout so readiness checks fail fast instead of hanging
// when Postgres is down.
const CONNECTION_TIMEOUT_MS = 2000;

export function createDatabase(databaseUrl: string): Database {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 5,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
  // pg emits 'error' on idle pool clients when the server drops their
  // connection (e.g. postgres stops). Without a listener the event crashes
  // the process and takes liveness down with it (caught by PKG-010-AC1
  // evidence). The pool discards the dead client; the next query reconnects.
  pool.on("error", () => {});
  return new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool }),
  });
}

export async function checkDatabaseReachable(db: Database): Promise<boolean> {
  try {
    await sql`SELECT 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}

export async function destroyDatabase(db: Database): Promise<void> {
  await db.destroy();
}
