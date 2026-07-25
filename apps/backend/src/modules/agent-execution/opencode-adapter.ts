import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { agentTurnReceiptSchema } from "@sv-playbook/contracts/agent-execution";
import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import type { EffectProbeResult } from "../jobs/index.js";

import type {
  AgentExecutionPort,
  AgentTurnObserveResult,
} from "./agent-execution-port.js";

const ENV_ALLOWLIST = [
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

export interface OpenCodeAdapterDeps {
  readonly opencodeBinary: string;
  readonly envAllowlist?: ReadonlyArray<string>;
  readonly markerDir?: string;
}

export class OpenCodeAgentExecutionPort implements AgentExecutionPort {
  private readonly opencodeBinary: string;
  private readonly envAllowlist: ReadonlyArray<string>;
  private readonly markerDir: string;
  private readonly processes = new Map<
    string,
    {
      process: Promise<{
        exitCode: number | null;
        stdout: string;
        stderr: string;
      }>;
      abort: AbortController;
    }
  >();
  // PKG-109: store the RunSpec's contextDigest per effectKey so the receipt
  // built in observe() carries the real digest (not a placeholder).
  private readonly contextDigests = new Map<string, string>();

  constructor(deps: OpenCodeAdapterDeps) {
    this.opencodeBinary = deps.opencodeBinary;
    this.envAllowlist = deps.envAllowlist ?? ENV_ALLOWLIST;
    this.markerDir =
      deps.markerDir ?? mkdtempSync(join(tmpdir(), "svp-agent-exec-"));
    if (!existsSync(this.markerDir)) {
      mkdirSync(this.markerDir, { recursive: true });
    }
  }

  private markerPath(effectKey: string): string {
    const safe = effectKey.replace(/[^a-zA-Z0-9_-]/g, "_");
    return join(this.markerDir, `${safe}.json`);
  }

  async start(
    spec: RunSpec,
    effectKey: string,
  ): Promise<{ sessionId: string; turnId: string }> {
    const { spawn } = await import("node:child_process");

    const env: Record<string, string | undefined> = {};
    for (const key of this.envAllowlist) {
      env[key] = process.env[key];
    }

    const message = JSON.stringify({
      role: spec.role,
      project: spec.project,
      conversation: spec.conversation,
      contextDigest: spec.contextDigest,
    });

    const abort = new AbortController();
    // Use single-string command on Windows (opencode may be a .cmd file).
    // Non-Windows: spawn the binary directly with args array.
    const isWin = process.platform === "win32";
    const escapedMessage = message.replace(/"/g, '\\"');
    const cmd = isWin
      ? `"${this.opencodeBinary}" run --format json "${escapedMessage}"`
      : this.opencodeBinary;
    const child = spawn(
      cmd,
      isWin ? [] : ["run", "--format", "json", message],
      {
        env: env as NodeJS.ProcessEnv,
        signal: abort.signal,
        stdio: ["pipe", "pipe", "pipe"],
        shell: isWin,
      },
    );

    const opened = new Promise<{
      exitCode: number | null;
      stdout: string;
      stderr: string;
    }>((resolve) => {
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.on("close", (code) => resolve({ exitCode: code, stdout, stderr }));
      child.on("error", () => resolve({ exitCode: null, stdout, stderr }));
    });

    this.processes.set(effectKey, { process: opened, abort });
    // Store the real contextDigest from the spec for the receipt (PKG-109).
    this.contextDigests.set(effectKey, spec.contextDigest);

    return { sessionId: effectKey, turnId: `turn-${effectKey}` };
  }

  async observe(
    sessionId: string,
    _turnId: string,
  ): Promise<AgentTurnObserveResult> {
    void _turnId;
    const entry = this.processes.get(sessionId);
    if (!entry) {
      return {
        state: "failed",
        detail: `no process found for session ${sessionId}`,
      };
    }

    const result = await entry.process;
    this.processes.delete(sessionId);

    // Delete context digest storage so it doesn't leak across runs.
    const contextDigest =
      this.contextDigests.get(sessionId) ?? "pending-digest";
    this.contextDigests.delete(sessionId);

    if (result.exitCode === 0) {
      const lines = result.stdout.trim().split("\n").filter(Boolean);
      const lastLine = lines[lines.length - 1];
      let structuredOutput: unknown = { raw: result.stdout };
      if (lastLine) {
        try {
          structuredOutput = JSON.parse(lastLine);
        } catch {
          structuredOutput = { raw: lastLine };
        }
      }

      const receipt: AgentTurnReceipt = {
        providerSessionId: sessionId,
        providerTurnId: `turn-${sessionId}`,
        contextDigest,
        structuredOutput,
      };

      try {
        writeFileSync(
          this.markerPath(sessionId),
          JSON.stringify(receipt),
          "utf8",
        );
      } catch {
        return { state: "completed", receipt };
      }

      return { state: "completed", receipt };
    }

    if (result.exitCode === null) {
      const detail = result.stderr.slice(0, 500) || "process was cancelled";
      return { state: "ambiguous", detail };
    }

    return {
      state: "failed",
      detail:
        result.stderr.slice(0, 500) ||
        `opencode exited with code ${result.exitCode}`,
    };
  }

  async cancel(sessionId: string): Promise<void> {
    const entry = this.processes.get(sessionId);
    if (!entry) return;

    entry.abort.abort();
    this.processes.delete(sessionId);
    this.contextDigests.delete(sessionId);
  }

  async probe(
    effectKey: string,
    _spec: RunSpec,
  ): Promise<EffectProbeResult<AgentTurnReceipt>> {
    void _spec;
    const markerPath = this.markerPath(effectKey);
    if (existsSync(markerPath)) {
      try {
        const data = readFileSync(markerPath, "utf8");
        const receipt = agentTurnReceiptSchema.parse(JSON.parse(data));
        return { state: "completed", receipt };
      } catch {
        return { state: "not-started" };
      }
    }

    return { state: "not-started" };
  }

  reconcile(effectKey: string, receipt: unknown): AgentTurnReceipt {
    return agentTurnReceiptSchema.parse(receipt);
  }

  cleanup(): void {
    for (const key of this.processes.keys()) {
      this.cancel(key);
    }
    this.processes.clear();
    this.contextDigests.clear();
    try {
      rmSync(this.markerDir, { recursive: true, force: true });
    } catch {
      return;
    }
  }
}
