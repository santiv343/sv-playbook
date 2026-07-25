import { sql, type Kysely } from "kysely";

// Foundation migration: proves the migration runner end to end without
// creating any application table (contract §6: PKG-010 owns no tables;
// migrator metadata tables are reported separately from the schema budget).
// Application tables arrive with their owner packages, one migration each.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SELECT 1`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SELECT 1`.execute(db);
}
