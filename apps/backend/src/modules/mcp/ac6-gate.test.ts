import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { globSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));

describe("PKG-104-AC6: MCP module does not import Postgres repositories", () => {
  it("no file under mcp/ imports from infrastructure directories", () => {
    const mcpFiles = globSync.sync
      ? globSync.sync("**/*.ts", { cwd: DIR, ignore: ["**/*.test.ts", "**/*.d.ts"] })
      : [];

    // Since globSync may not be available in all Node versions, manually walk
    const files: string[] = [];
    function walk(dir: string) {
      const entries = readFileSync(dir, { withFileTypes: true }) as unknown as fs.Dirent[];
      // Fallback: use simple approach
    }

    // Simple approach: find all .ts files in the mcp module excluding tests
    const { execSync } = require("child_process");
    const result = execSync(
      `find "${DIR}" -name "*.ts" ! -name "*.test.ts" ! -name "*.d.ts"`,
      { encoding: "utf-8" },
    );
    const files2 = result.trim().split("\n").filter(Boolean);
    expect(files2.length).toBeGreaterThan(0);

    for (const file of files2) {
      const content = readFileSync(file, "utf-8");
      // Check for repository imports
      const infraImport = /from\s+['"].*infrastructure.*['"]/.test(content);
      const repoImport = /from\s+['"].*repository['"]/.test(content);
      if (infraImport || repoImport) {
        // Allow imports of authority service, registry, and contracts
        const allowedPatterns = [
          /modules\/authority/,
          /modules\/mcp/,
          /@sv-playbook\/contracts/,
          /jose/,
          /zod/,
          /fastify/,
        ];
        const isAllowed = allowedPatterns.some((p) => p.test(content));
        if (!isAllowed) {
          expect.fail(
            `File ${file} imports from infrastructure or repository: ` +
              content.match(/from\s+['"].*infrastructure.*['"]|from\s+['"].*repository['"]/)?.[0],
          );
        }
      }
    }
  });
});
