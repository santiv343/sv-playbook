import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

// Forbidden import patterns (module-level for use by both gate and negative tests).
const FORBIDDEN = [
  /from\s+['"].*infrastructure\//,
  /from\s+['"].*postgres-.*repository/,
  /from\s+['"].*repository\.js/,
  /from\s+['"].*kysely/,
  /from\s+['"].*connection\.js/,
] as const;

function matchesAny(line: string): boolean {
  return FORBIDDEN.some((p) => p.test(line));
}

// Directories the gate SKIPS entirely (fixtures, generated, etc.).
const DENY_DIRS = new Set(["__fixtures__"]);

function collectTsSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (DENY_DIRS.has(entry.name)) continue;
      files.push(...collectTsSources(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts") &&
      !entry.name.startsWith(".")
    ) {
      files.push(full);
    }
  }
  return files;
}

describe("PKG-104-AC6: MCP module does not import Postgres repositories", () => {
  it("per-import: no forbidden import in any mcp/ source file", () => {
    const files = collectTsSources(DIR);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, "utf-8");
      for (const line of content.split("\n")) {
        const m = line.match(/from\s+['"]([^'"]+)['"]/);
        if (!m || !m[1]) continue;

        // Skip relative imports that stay inside the mcp module.
        if (m[1].startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), m[1]);
          if (resolved.startsWith(DIR)) continue;
        }

        // PER-IMPORT: any line matching a forbidden pattern fails the gate.
        if (matchesAny(line)) {
          expect.fail(
            `File ${path.relative(DIR, file)} has forbidden import:\n` +
              `  ${line.trim()}\n` +
              `MCP must NOT import infrastructure/repository modules. ` +
              `Use AuthorityService + OperationRegistry + contracts only.`,
          );
        }
      }
    }
  });
});

describe("PKG-104-AC6-NEGATIVE: gate catches forbidden repository imports", () => {
  // Verifies the detection logic itself works — no temp files needed.

  it("detects real-world forbidden import lines", () => {
    const cases = [
      `import { q } from "../infrastructure/postgres-repo.js"`,
      `import { p } from "../../infrastructure/connection.js"`,
      `import type { R } from "./infrastructure/some-repository.js"`,
      `import { d } from "../../platform/postgres/connection.js"`,
      `import { s } from "kysely"`,
      `import type { K } from "kysely"`,
    ];
    for (const line of cases) {
      expect(matchesAny(line)).toBe(true);
    }
  });

  it("allows legitimate MCP module imports", () => {
    const cases = [
      `import type { FastifyPluginAsync } from "fastify"`,
      `import { MCP_PROBLEM_TYPES } from "@sv-playbook/contracts/mcp"`,
      `import type { AuthorityService } from "../../authority/application/authority-service.js"`,
      `import type { OperationRegistry } from "../../authority/application/operation-registry.js"`,
      `import { sendProblem } from "../../../platform/http/problem.js"`,
      `import type { CapabilityService } from "../application/capability-service.js"`,
      `import { SignJWT, jwtVerify } from "jose"`,
      `import type { ZodType } from "zod"`,
      `import { deriveMcpTools, type McpTool } from "./mcp-tool-catalog.js"`,
    ];
    for (const line of cases) {
      expect(matchesAny(line)).toBe(false);
    }
  });

  it("per-import catches a forbidden import in a file that also has allowed imports", () => {
    // The OLD gate had a per-file allowlist: if the FILE content contained
    // any allowed string (e.g. "modules/authority", "@sv-playbook/contracts"),
    // the whole file passed even if it also had a forbidden import.
    // This test proves the fix: per-import catches it regardless.
    const lines = [
      `import { contracts } from "@sv-playbook/contracts";`,
      `import { Kysely } from "kysely";  // forbidden, old gate missed this because it scanned per-file`,
      `export const x = 1;`,
    ];

    // The old per-file approach: content.includes("@sv-playbook/contracts") → passes the whole file.
    const joined = lines.join("\n");
    const oldGatePassed = joined.includes("@sv-playbook/contracts");
    expect(oldGatePassed).toBe(true); // old gate would have let this through — broken

    // The new per-import approach: scans each line individually.
    const badLine = lines[1]!;
    expect(matchesAny(badLine)).toBe(true); // new gate catches it
  });
});
