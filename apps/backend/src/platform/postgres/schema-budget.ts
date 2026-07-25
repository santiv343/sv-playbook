import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { sql } from "kysely";

import type { Database } from "./connection.js";

// Schema budget support (PKG-029, contract §6/§21). The single authorized
// universe of application tables is the §6 manifest in the implementation
// contract; this module derives that set from the document itself so the
// budget gate never depends on a second hand-maintained list.
//
// The integrated-table budget for the current slice is asserted in
// schema-budget.integration.test.ts; a package that legitimately adds a
// manifest table updates that assertion in the same change (the failure
// message says so).

const REPO_ROOT = fileURLToPath(new URL("../../../../..", import.meta.url));
const CONTRACT_PATH = `${REPO_ROOT}/docs/superpowers/specs/architecture-2026-07-23/implementation-contract.md`;

// Metadata tables owned by the migration tool (kysely). Reported separately
// from the application schema budget, as contract §6 requires.
export const MIGRATOR_METADATA_TABLES = [
  "kysely_migration",
  "kysely_migration_lock",
] as const;

// Parses contract §6 ("Estado y tablas esperadas al cierre de S3") and
// returns the authorized application table names.
export async function readAuthorizedApplicationTables(): Promise<
  ReadonlySet<string>
> {
  const markdown = await readFile(CONTRACT_PATH, "utf8");
  const sectionStart = markdown.indexOf("## 6. Estado y tablas");
  if (sectionStart === -1) {
    throw new Error("contract §6 section not found");
  }
  const rest = markdown.slice(sectionStart);
  const nextSection = rest.indexOf("\n## ");
  const section = nextSection === -1 ? rest : rest.slice(0, nextSection);
  const tables = new Set<string>();
  for (const match of section.matchAll(/\|\s*\d+\s*\|\s*`([^`]+)`\s*\|/g)) {
    tables.add(match[1]!);
  }
  if (tables.size === 0) {
    throw new Error("contract §6 manifest parsed to zero tables");
  }
  return tables;
}

export async function listPublicTables(db: Database): Promise<string[]> {
  const result = await sql<{ table_name: string }>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' ORDER BY table_name
  `.execute(db);
  return result.rows.map((row) => row.table_name);
}

export function partitionTables(names: readonly string[]): {
  application: string[];
  metadata: string[];
} {
  const metadata = new Set<string>(MIGRATOR_METADATA_TABLES);
  return {
    application: names.filter((name) => !metadata.has(name)),
    metadata: names.filter((name) => metadata.has(name)),
  };
}
