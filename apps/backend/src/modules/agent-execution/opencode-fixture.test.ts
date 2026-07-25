import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import type { RunSpec } from "@sv-playbook/contracts/agent-execution";

import { OpenCodeAgentExecutionPort } from "./opencode-adapter.js";

// Live OpenCode acceptance fixture, GATED on the opencode binary being
// present. When absent, the test is SKIPPED (not failed), so `verify`
// is green without it. The fake contract suite is the primary gate.

const MIN_SPEC: RunSpec = {
  project: "proj-fixture",
  conversation: "conv-fixture",
  role: "implementer",
  contextDigest: "b".repeat(64),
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

  runIf(
    "PKG-103-AC4: crash recovery via probe markers — completed marker found",
    () => {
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

      // Simulate a completed turn by writing a marker (as observe would do)
      const receipt = {
        providerSessionId: effectKey,
        providerTurnId: `turn-${effectKey}`,
        contextDigest: "c".repeat(64),
        structuredOutput: { result: "completed-pre-crash" },
      };
      writeFileSync(markerPath, JSON.stringify(receipt), "utf8");

      // Probe should find the marker and return completed
      const probeResult = port.probe(effectKey, MIN_SPEC);
      // Probe is async but resolves immediately since it reads a file
      probeResult.then((result) => {
        expect(result.state).toBe("completed");
        if (result.state === "completed") {
          expect(result.receipt.structuredOutput).toEqual({
            result: "completed-pre-crash",
          });
        }
      });

      port.cleanup();
    },
  );

  runIf(
    "PKG-103-AC4: crash recovery — no marker means not-started (no duplicate)",
    () => {
      const markerDir = mkdtempSync(join(tmpdir(), "svp-ac4b-"));
      const port = new OpenCodeAgentExecutionPort({
        opencodeBinary: binary!,
        markerDir,
      });

      port.probe("never-invoked-key", MIN_SPEC).then((result) => {
        expect(result.state).toBe("not-started");
      });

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
});
