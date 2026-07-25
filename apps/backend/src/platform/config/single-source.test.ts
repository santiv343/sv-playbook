import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Mechanized PRINCIPLE-011 / REQ-037 gate: operational defaults live exactly
// once (config/instance.json for instance opinions, environment.ts for
// process environment). A consumer re-declaring one of these literals fails
// this test.
const REPO_ROOT = fileURLToPath(new URL("../../../../..", import.meta.url));

// Literals whose single authored home is config/instance.json.
const INSTANCE_LITERALS = [
  /TIER-\d/,
  /fast-forward-only/,
  /noObservableProgressSeconds\s*[:=]\s*\d+/,
];
// Literals whose single authored home is environment.ts.
const ENVIRONMENT_LITERALS = [
  /0\.0\.0\.0/,
  /config\/instance\.json/,
  /apps\/frontend\/dist/,
];

// Files allowed to contain the literals: the schema/default homes, the tests
// that exercise them, and fixtures.
const ALLOWLIST = new Set([
  "apps/backend/src/platform/config/environment.ts",
  "apps/backend/src/platform/config/instance.ts",
]);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      yield* walk(full);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      yield full;
    }
  }
}

function consumerFiles(): string[] {
  const files: string[] = [];
  for (const root of ["apps/backend/src", "apps/frontend/src"]) {
    for (const file of walk(join(REPO_ROOT, root))) {
      const rel = relative(REPO_ROOT, file).replaceAll("\\", "/");
      if (rel.endsWith(".test.ts") || rel.endsWith(".test.tsx")) continue;
      if (rel.includes("/fixtures/")) continue;
      if (ALLOWLIST.has(rel)) continue;
      files.push(rel);
    }
  }
  return files;
}

describe("single source for defaults (REQ-037)", () => {
  it("no consumer module duplicates an instance or environment default", () => {
    const offenders: string[] = [];
    for (const rel of consumerFiles()) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      for (const pattern of [...INSTANCE_LITERALS, ...ENVIRONMENT_LITERALS]) {
        if (pattern.test(source)) {
          offenders.push(`${rel} matches ${pattern}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
