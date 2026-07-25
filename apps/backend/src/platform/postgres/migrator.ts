import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FileMigrationProvider, Migrator } from "kysely/migration";

import type { Database } from "./connection.js";

// The migrations folder resolves next to this module in both src (vitest,
// tsx) and dist (compiled) layouts.
export function migrationsPath(): string {
  return fileURLToPath(new URL("./migrations", import.meta.url));
}

export function createMigrator(db: Database): Migrator {
  return new Migrator({
    db,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: migrationsPath(),
      // Default dynamic import breaks on Windows absolute paths (c:\...);
      // converting to a file:// URL keeps the loader portable.
      import: async (filePath: string) =>
        import(pathToFileURL(filePath).href) as Promise<never>,
    }),
    allowUnorderedMigrations: false,
  });
}

export interface MigrationStatus {
  readonly executed: readonly string[];
  readonly pending: readonly string[];
}

export async function getMigrationStatus(
  db: Database,
): Promise<MigrationStatus> {
  const migrations = await createMigrator(db).getMigrations();
  const executed: string[] = [];
  const pending: string[] = [];
  for (const migration of migrations) {
    if (migration.executedAt) {
      executed.push(migration.name);
    } else {
      pending.push(migration.name);
    }
  }
  return { executed, pending };
}

export type MigrateResult =
  | { readonly ok: true; readonly executed: readonly string[] }
  | { readonly ok: false; readonly error: string };

export async function migrateToLatest(db: Database): Promise<MigrateResult> {
  const { error, results } = await createMigrator(db).migrateToLatest();
  if (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const executed = (results ?? [])
    .filter((r) => r.status === "Success")
    .map((r) => r.migrationName);
  return { ok: true, executed };
}
