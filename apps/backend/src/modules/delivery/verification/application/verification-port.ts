import type { VerificationConfig } from "@sv-playbook/contracts/delivery/verification";

// VerificationPort (PKG-301, AC3/AC4): executes the configured verify
// command against the EXACT candidate SHA with a real subprocess. The
// caller-supplied `worktreeAbsolutePath` MUST already have its git HEAD at
// `candidateSha` (candidate creation leaves the workspace's git state
// there, per the receipt's documented choice — see create-candidate.ts) —
// the adapter re-checks this itself with a real `git rev-parse HEAD`
// before running anything, so verify can never silently run against a
// live working tree or a different SHA (the package's stop condition).
// There is no field anywhere on this port for an agent to report its own
// "it passed" — the ONLY source of truth is the real process exit code
// (AC4).

export interface VerificationRunInput {
  readonly worktreeAbsolutePath: string;
  readonly candidateSha: string;
  readonly config: VerificationConfig;
}

export type VerificationRunResult =
  | {
      readonly ok: true;
      readonly exitCode: number;
      readonly passed: boolean;
      readonly startedAt: string;
      readonly finishedAt: string;
      readonly outputRef: string;
      readonly outputTruncated: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: "head-mismatch";
      readonly expectedSha: string;
      readonly actualSha: string;
    };

export interface VerificationPort {
  run(input: VerificationRunInput): Promise<VerificationRunResult>;
}
