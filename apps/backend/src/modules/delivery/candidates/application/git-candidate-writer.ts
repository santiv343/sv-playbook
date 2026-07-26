// GitCandidateWriterPort (PKG-301): the ONLY place that runs `git add` /
// `git commit` for a candidate. The implementer/agent process never calls
// this — it has no DB credentials and no handle to this port (same
// isolation PKG-300 already established for the workspace lifecycle). The
// commit identity is a fixed SYSTEM identity, never anything derived from
// the agent/session, which is the exact stop-condition boundary this
// package names ("Candidate commit lo controla agent").
export const CANDIDATE_COMMIT_IDENTITY = {
  name: "sv-playbook runtime",
  email: "runtime@sv-playbook.local",
} as const;

export interface GitCandidateWriterInput {
  readonly worktreeAbsolutePath: string;
  readonly baseSha: string;
  readonly message: string;
}

export interface GitCandidateWriterResult {
  readonly candidateSha: string;
  readonly diffDigest: string;
}

export interface GitCandidateWriterPort {
  createCommit(
    input: GitCandidateWriterInput,
  ): Promise<GitCandidateWriterResult>;
}
