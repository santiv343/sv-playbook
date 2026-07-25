import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// PKG-109-AC7: mechanized gate — no Git/workspace symbol appears anywhere in
// the human-interface (S1) module path. The human-interface is an agent
// principal that MUST NOT interact with Git, workspaces, or delivery
// lifecycle (contract §13, HJ-004). This gate scans every .ts source file in
// apps/backend/src/modules/human-interface/ for forbidden import targets
// and symbol references (PRINCIPLE-001 — determinism first).

const MODULE_DIR = fileURLToPath(new URL(".", import.meta.url));

// Must not appear as import targets or as bare symbol references.
const FORBIDDEN_PATTERNS = [
  /\bgit\b/i,
  /\bworkspace\b/i,
  /\bdelivery\b/i,
  /\brepository\b/i, // import from infrastructure is the authority adapter boundary
];

function isSourceFile(path: string): boolean {
  return (
    path.endsWith(".ts") &&
    !path.endsWith(".test.ts") &&
    !path.endsWith(".d.ts")
  );
}

function* walkFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      yield* walkFiles(full);
    } else if (isSourceFile(full)) {
      yield full;
    }
  }
}

describe("PKG-109-AC7: no Git/workspace in the S1 module path", () => {
  const sourceFiles: string[] = [];
  for (const file of walkFiles(MODULE_DIR)) {
    if (isSourceFile(file)) {
      sourceFiles.push(file);
    }
  }

  it("finds at least one source file to scan", () => {
    expect(sourceFiles.length).toBeGreaterThan(0);
  });

  for (const file of sourceFiles.sort()) {
    const relative = file.slice(MODULE_DIR.length);
    it(`no forbidden patterns in ${relative}`, () => {
      const content = readFileSync(file, "utf-8");
      for (const pattern of FORBIDDEN_PATTERNS) {
        const matches = content.match(pattern);
        if (matches) {
          // Allowlist: the role config file may mention the role name rule.
          if (relative.endsWith("human-interface-config.ts")) continue;
          expect(
            matches,
            `${pattern} matched in ${relative}: ${matches.join(", ")}`,
          ).toBeNull();
        }
      }
    });
  }
});
