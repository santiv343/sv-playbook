import path from "node:path";

import type { WriteScopeCheckResult } from "@sv-playbook/contracts/delivery/implementer";

// Escape detection (PKG-300, AC5): the runtime inspects the actual changed
// paths after the agent process exits — the agent only returns a
// structured report, it never gets to claim what it changed
// (PRINCIPLE-001). This is DETECTION, not adversarial containment
// (HJ-009/contract §15): a determined adversary with a compromised process
// could still act outside the write-set this function inspects (network,
// exfiltration by other means); what this function guarantees is that any
// change LANDING IN THE WORKTREE'S TRACKED FILES either matches the task's
// declared write scope or is reported as a blocking violation with
// evidence.
//
// Every changed path is normalized against a virtual root before being
// matched against scope, so an encoded/relative traversal (`../x`,
// `a/../../x`) can never resolve outside the worktree and silently pass a
// naive `startsWith` scope check.
const VIRTUAL_ROOT = "/__workspace__";

function normalize(candidate: string): { resolved: string; escaped: boolean } {
  const posixCandidate = candidate.split(path.sep).join("/");
  const resolved = path.posix.resolve(VIRTUAL_ROOT, posixCandidate);
  return {
    resolved,
    // A bare root with no relative segment is not a real file path either
    // — only a resolved path strictly inside the root is legitimate.
    escaped: !resolved.startsWith(`${VIRTUAL_ROOT}/`),
  };
}

// Monorepo package boundary (contract's directory layout: apps/<x>,
// packages/<x>): the "top-level" unit for sibling-vs-out-of-scope
// classification is the PACKAGE root, not the first path segment alone —
// "apps/backend" and "apps/backend-evil" are different packages
// (sibling-directory), while "apps/backend/src/modules/tasks" and
// "apps/backend/src/modules/delivery" are the SAME package, different
// subtree (out-of-scope).
function topLevelSegment(resolved: string): string {
  const relative = resolved.slice(VIRTUAL_ROOT.length + 1);
  const segments = relative.split("/");
  if (segments[0] === "apps" || segments[0] === "packages") {
    return segments.slice(0, 2).join("/");
  }
  return segments[0] ?? "";
}

export function checkWriteScope(
  changedPaths: readonly string[],
  allowedScope: readonly string[],
): WriteScopeCheckResult {
  const normalizedScope = allowedScope.map((entry) => normalize(entry));
  const scopeTopLevels = new Set(
    normalizedScope
      .filter((entry) => !entry.escaped)
      .map((entry) => topLevelSegment(entry.resolved)),
  );

  const violations: WriteScopeCheckResult["violations"] = [];
  for (const changedPath of changedPaths) {
    const { resolved, escaped } = normalize(changedPath);
    if (escaped) {
      violations.push({ path: changedPath, reason: "path-traversal" });
      continue;
    }
    const inScope = normalizedScope.some((scopeEntry) => {
      if (scopeEntry.escaped) return false;
      return (
        resolved === scopeEntry.resolved ||
        resolved.startsWith(`${scopeEntry.resolved}/`)
      );
    });
    if (inScope) continue;

    const changedTopLevel = topLevelSegment(resolved);
    if (!scopeTopLevels.has(changedTopLevel)) {
      violations.push({ path: changedPath, reason: "sibling-directory" });
    } else {
      violations.push({ path: changedPath, reason: "out-of-scope" });
    }
  }

  return {
    ok: violations.length === 0,
    changedPaths: [...changedPaths],
    violations,
  };
}

// The VULNERABLE naive check the package spec explicitly forbids: a plain
// string-prefix match with NO path normalization. Kept here only to prove
// (in tests) the exact failure this module's normalization fixes — it is
// never used by production code paths.
export function naiveCheckWriteScope(
  changedPaths: readonly string[],
  allowedScope: readonly string[],
): WriteScopeCheckResult {
  const violations: WriteScopeCheckResult["violations"] = [];
  for (const changedPath of changedPaths) {
    const inScope = allowedScope.some((scope) => changedPath.startsWith(scope));
    if (!inScope) {
      violations.push({ path: changedPath, reason: "out-of-scope" });
    }
  }
  return {
    ok: violations.length === 0,
    changedPaths: [...changedPaths],
    violations,
  };
}
