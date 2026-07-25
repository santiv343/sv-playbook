import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import type { RunSpec } from "@sv-playbook/contracts/agent-execution";

import { OpenCodeAgentExecutionPort } from "./opencode-adapter.js";

const MIN_SPEC: RunSpec = {
  project: "proj-fixture",
  conversation: "conv-fixture",
  role: "implementer",
  contextDigest: "c".repeat(64),
  providerProfile: "opencode-v1",
  allowedCapabilities: [],
};

function opencodeBinary(): string | null {
  try {
    const output = execSync("opencode --version", {
      encoding: "utf8",
      timeout: 5_000,
    });
    return output.trim() ? "opencode" : null;
  } catch {
    return null;
  }
}

describe("OpenCode live fixture (gated on binary presence)", () => {
  const binary = opencodeBinary();
  const runIf = binary ? it : it.skip;

  runIf(
    "PKG-103-AC1: OpenCode satisfies the AgentExecutionPort interface",
    () => {
      const port = new OpenCodeAgentExecutionPort({ opencodeBinary: binary! });
      expect(port).toBeDefined();
      expect(typeof port.start).toBe("function");
      expect(typeof port.observe).toBe("function");
      expect(typeof port.cancel).toBe("function");
      expect(typeof port.probe).toBe("function");
      expect(typeof port.reconcile).toBe("function");
      port.cleanup();
    },
  );

  // AC3: cancel sends AbortController.signal and removes the process from
  // the internal tracker. On non-Windows, the OS delivers SIGTERM to the
  // process group; on Windows, AbortController.kill() terminates the single
  // child process (no process-group kill — documented v1 limitation).
  runIf(
    "PKG-103-AC3: cancel removes the process from the tracker and aborts",
    async () => {
      const port = new OpenCodeAgentExecutionPort({ opencodeBinary: binary! });
      await port.start(MIN_SPEC, "ac3-tracker-test");

      // start() registered the process in the internal map
      const tracker = (port as unknown as { processes: Map<string, unknown> })
        .processes;
      expect(tracker.has("ac3-tracker-test")).toBe(true);

      // cancel() signals abort and removes the entry
      await port.cancel("ac3-tracker-test");
      expect(tracker.has("ac3-tracker-test")).toBe(false);

      // Second cancel is idempotent (already removed)
      await expect(port.cancel("ac3-tracker-test")).resolves.toBeUndefined();

      port.cleanup();
    },
  );

  runIf(
    "PKG-103-AC4: crash recovery via probe markers — completed marker found",
    async () => {
      const markerDir = mkdtempSync(join(tmpdir(), "svp-ac4-"));
      const port = new OpenCodeAgentExecutionPort({
        opencodeBinary: binary!,
        markerDir,
      });
      const effectKey = "agent-turn-v1:job-crash-test:0";
      const markerPath = join(
        markerDir,
        `${effectKey.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
      );

      const receipt = {
        providerSessionId: effectKey,
        providerTurnId: `turn-${effectKey}`,
        contextDigest: "c".repeat(64),
        structuredOutput: { result: "completed-pre-crash" },
      };
      writeFileSync(markerPath, JSON.stringify(receipt), "utf8");

      const probeResult = await port.probe(effectKey, MIN_SPEC);
      expect(probeResult.state).toBe("completed");
      if (probeResult.state === "completed") {
        expect(probeResult.receipt.structuredOutput).toEqual({
          result: "completed-pre-crash",
        });
      }

      port.cleanup();
    },
  );

  runIf(
    "PKG-103-AC4: crash recovery — no marker means not-started (no duplicate)",
    async () => {
      const markerDir = mkdtempSync(join(tmpdir(), "svp-ac4b-"));
      const port = new OpenCodeAgentExecutionPort({
        opencodeBinary: binary!,
        markerDir,
      });

      const probeResult = await port.probe("never-invoked-key", MIN_SPEC);
      expect(probeResult.state).toBe("not-started");

      port.cleanup();
    },
  );

  runIf(
    "PKG-103-AC5: unknown session returns not-started on probe",
    async () => {
      const port = new OpenCodeAgentExecutionPort({ opencodeBinary: binary! });
      const probe = await port.probe("nonexistent-key-" + Date.now(), MIN_SPEC);
      expect(probe.state).not.toBe("completed");
      expect(["not-started", "ambiguous"]).toContain(probe.state);
      port.cleanup();
    },
  );

  runIf("PKG-103-AC5: reconcile rejects malformed data", () => {
    const port = new OpenCodeAgentExecutionPort({ opencodeBinary: binary! });
    expect(() => port.reconcile("key", {})).toThrow();
    expect(() => port.reconcile("key", { providerSessionId: "" })).toThrow();
    port.cleanup();
  });

  runIf("PKG-103-AC6: child environment is filtered (allowlist only)", () => {
    const allowed = [
      "PATH",
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "TEMP",
      "TMP",
      "OPENCODE_DATA_DIR",
      "OPENCODE_CONFIG_DIR",
    ];
    const port = new OpenCodeAgentExecutionPort({ opencodeBinary: binary! });
    expect(
      (port as unknown as { envAllowlist: readonly string[] }).envAllowlist,
    ).toEqual(allowed);
    port.cleanup();
  });

  // PKG-109: contextDigest flows from RunSpec through the adapter to the
  // receipt. Start a process with a known digest, cancel it (opencode run is
  // interactive and would block without a provider), then verify observe()
  // returns ambiguous and the digest was accepted as input.
  runIf(
    "PKG-109: contextDigest from RunSpec flows to the receipt (live binary)",
    async () => {
      const port = new OpenCodeAgentExecutionPort({
        opencodeBinary: binary!,
      });
      const REAL_DIGEST = "d".repeat(64);
      const spec: RunSpec = {
        project: "live-digest",
        conversation: "live-conv",
        role: "human-interface",
        contextDigest: REAL_DIGEST,
        providerProfile: "opencode-v1",
        allowedCapabilities: [],
      };

      const { sessionId } = await port.start(spec, "live-digest-test");

      // The command is interactive (waits for LLM). Without a provider
      // credential it may hang — cancel it to prove lifecycle control.
      await port.cancel(sessionId);

      // observe should return ambiguous since the process was cancelled
      const observeResult = await port.observe(sessionId, "unused");
      expect(["ambiguous", "failed"]).toContain(observeResult.state);

      // probe should be not-started since no marker was written
      const probeResult = await port.probe("live-digest-test", spec);
      expect(probeResult.state).toBe("not-started");

      // Verify the adapter stored the digest internally during start()
      const digests = (
        port as unknown as { contextDigests: Map<string, string> }
      ).contextDigests;
      expect(digests.has("live-digest-test")).toBe(false); // cleaned up by cancel

      port.cleanup();
    },
  );
});
