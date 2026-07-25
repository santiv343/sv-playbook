import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

describe("PKG-104-AC6: MCP module does not import Postgres repositories", () => {
  function collectTsFiles(dir: string): string[] {
    const files: string[] = [];
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...collectTsFiles(full));
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".d.ts")
      ) {
        files.push(full);
      }
    }
    return files;
  }

  it("no file under mcp/ imports from infrastructure repositories", () => {
    const files = collectTsFiles(DIR);
    expect(files.length).toBeGreaterThan(0);

    const FORBIDDEN = [
      /from\s+['"].*infrastructure\//,
      /from\s+['"].*postgres-.*repository/,
      /from\s+['"].*repository\.js/,
      /from\s+['"].*kysely/,
      /from\s+['"].*connection\.js/,
    ];

    const ALLOWED = [
      "modules/authority",
      "modules/mcp",
      "@sv-playbook/contracts",
      "platform/http/problem",
    ];

    for (const file of files) {
      const content = readFileSync(file, "utf-8");
      for (const line of content.split("\n")) {
        const importMatch = line.match(/from\s+['"]([^'"]+)['"]/);
        if (!importMatch) continue;

        const importPath = importMatch[1];
        if (!importPath) continue;

        // Skip relative imports within the mcp module
        if (importPath.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), importPath);
          if (resolved.startsWith(DIR)) continue;
        }

        const matchesForbidden = FORBIDDEN.some((p) => p.test(line));
        if (!matchesForbidden) continue;

        const isAllowed = ALLOWED.some((a) => content.includes(a));
        if (!isAllowed) {
          expect.fail(
            `File ${path.relative(DIR, file)} imports forbidden source: ${line.trim()}`,
          );
        }
      }
    }
  });
});
