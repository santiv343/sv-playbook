import { loadEnvironment } from "../config/environment.js";
import { createDatabase, destroyDatabase } from "./connection.js";
import { getMigrationStatus, migrateToLatest } from "./migrator.js";

// Migration runner. Runs pending migrations to latest and prints a JSON
// summary; exit 0 when the database is current afterwards, 1 otherwise.
// Usage: SVP_DATABASE_URL=... node dist/platform/postgres/migrate.js
async function main(): Promise<number> {
  const env = loadEnvironment(process.env);
  if (!env.ok) {
    console.error(JSON.stringify({ ok: false, issues: env.issues }));
    return 1;
  }
  const db = createDatabase(env.environment.databaseUrl);
  try {
    const result = await migrateToLatest(db);
    if (!result.ok) {
      console.error(JSON.stringify({ ok: false, error: result.error }));
      return 1;
    }
    const status = await getMigrationStatus(db);
    const summary = {
      ok: status.pending.length === 0,
      executed: status.executed,
      pending: status.pending,
    };
    console.log(JSON.stringify(summary));
    return summary.ok ? 0 : 1;
  } finally {
    await destroyDatabase(db);
  }
}

process.exitCode = await main();
