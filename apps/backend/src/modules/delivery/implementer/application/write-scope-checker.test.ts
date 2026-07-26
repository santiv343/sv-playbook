import { describe, expect, it } from "vitest";

import {
  checkWriteScope,
  naiveCheckWriteScope,
} from "./write-scope-checker.js";

// Escape detection (PKG-300, AC5). RED first: prove the naive/vulnerable
// scope check that a straightforward implementation reaches for
// (`path.startsWith(scope)`) actually lets a traversal escape through —
// this is the exact vulnerable behavior the package spec calls out by
// name. GREEN: the real `checkWriteScope` normalizes first and blocks it.

describe("write-scope escape detection", () => {
  it("RED: naive startsWith scope check lets a sibling-prefixed path escape", () => {
    // "apps/backend-evil" starts with "apps/backend" as a raw string, even
    // though it is a completely different, out-of-scope directory.
    const result = naiveCheckWriteScope(
      ["apps/backend-evil/malicious.ts"],
      ["apps/backend"],
    );
    // Vulnerable: this WRONGLY reports ok=true.
    expect(result.ok).toBe(true);
  });

  it("RED: naive startsWith scope check also lets literal `..` traversal through", () => {
    const result = naiveCheckWriteScope(
      ["apps/backend/../../secrets.env"],
      ["apps/backend"],
    );
    // Vulnerable: the raw string literally starts with "apps/backend", so
    // the naive check wrongly allows a traversal escape too.
    expect(result.ok).toBe(true);
  });

  it("GREEN: checkWriteScope blocks the sibling-prefix escape the naive check missed", () => {
    const result = checkWriteScope(
      ["apps/backend-evil/malicious.ts"],
      ["apps/backend"],
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([
      { path: "apps/backend-evil/malicious.ts", reason: "sibling-directory" },
    ]);
  });

  it("GREEN: checkWriteScope blocks `..` path traversal", () => {
    const result = checkWriteScope(
      ["apps/backend/../../../secrets.env"],
      ["apps/backend"],
    );
    expect(result.ok).toBe(false);
    expect(result.violations[0]?.reason).toBe("path-traversal");
  });

  it("GREEN: checkWriteScope allows a file inside the declared scope", () => {
    const result = checkWriteScope(
      ["apps/backend/src/modules/delivery/implementer/foo.ts"],
      ["apps/backend/src/modules/delivery/implementer"],
    );
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("GREEN: an out-of-scope file under an in-scope top-level dir is out-of-scope, not sibling-directory", () => {
    const result = checkWriteScope(
      ["apps/backend/src/modules/tasks/tasks-service.ts"],
      ["apps/backend/src/modules/delivery"],
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([
      {
        path: "apps/backend/src/modules/tasks/tasks-service.ts",
        reason: "out-of-scope",
      },
    ]);
  });

  it("GREEN: a completely different top-level directory is sibling-directory", () => {
    const result = checkWriteScope(
      ["packages/contracts/src/evil.ts"],
      ["apps/backend/src/modules/delivery"],
    );
    expect(result.violations).toEqual([
      { path: "packages/contracts/src/evil.ts", reason: "sibling-directory" },
    ]);
  });
});
