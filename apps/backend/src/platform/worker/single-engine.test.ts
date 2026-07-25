import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// PKG-101-AC7 (contract §12/§21): there is exactly ONE worker loop / job
// engine in the backend. Mechanized: the engine's system-only capabilities
// (claim / execute / recover) may only be referenced by the engine module
// itself, its barrel, and the single worker loop in platform/worker; the
// worker loop factory may only be defined in platform/worker and invoked by
// the composition root. Any second engine, poll loop or placeholder fails
// this gate.

const BACKEND_SRC = fileURLToPath(new URL("../..", import.meta.url));

function listSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      files.push(full);
    }
  }
  return files;
}

function filesContaining(needle: string): string[] {
  return listSourceFiles(BACKEND_SRC)
    .filter((file) => readFileSync(file, "utf8").includes(needle))
    .map((file) => relative(BACKEND_SRC, file).replaceAll("\\", "/"))
    .sort();
}

// The engine definition names the capabilities; the single worker loop is
// the only caller. The module barrel re-exports the JobEngine TYPE only, so
// it never mentions a capability name.
const ENGINE_CAPABILITY_ALLOWLIST = [
  "modules/jobs/application/job-engine.ts",
  "platform/worker/worker-loop.ts",
];

describe("PKG-101-AC7: a single worker loop / engine exists", () => {
  it("claim/execute/recover capabilities have no callers outside the worker loop", () => {
    for (const capability of [
      "claimNextStep",
      "executeClaimedStep",
      "recoverExpiredLeases",
    ]) {
      expect(filesContaining(capability)).toEqual(ENGINE_CAPABILITY_ALLOWLIST);
    }
  });

  it("exactly one worker loop factory exists, called only by the composition root", () => {
    expect(filesContaining("createWorkerLoop")).toEqual([
      "app.ts",
      "platform/worker/worker-loop.ts",
    ]);
  });

  it("the PKG-029 placeholder seam is gone — the real worker replaced it", () => {
    expect(filesContaining("startWorkerPlaceholder")).toEqual([]);
  });

  it("no second poll loop over job state exists", () => {
    // The worker loop is the only file allowed to combine a poll timer with
    // the job engine. The only other authorized poll in the backend is the
    // PKG-022 SSE stream, which polls app_events (a different, older
    // mechanism — not a job-state loop); any NEW file mentioning a polling
    // interval fails this gate.
    expect(filesContaining("pollIntervalMs").sort()).toEqual([
      "platform/events/event-stream-plugin.ts",
      "platform/worker/worker-loop.ts",
    ]);
  });
});
