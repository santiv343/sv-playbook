import type { JobDetail, JobSummary } from "@sv-playbook/contracts/jobs";

import type { GetJobResult, ListJobsResult } from "./jobs-api.js";

// View-model derivation for the jobs feature (PKG-101). Pure and testable
// without a QueryClient (the page passes the TanStack Query state subset).
// Invariants (REQ-027):
// - unavailable is honest: backend down, query error or an unparseable
//   payload renders "unavailable", never empty and never fabricated data;
// - every ready signal carries source, observedAt and a derived freshness;
// - unauthenticated is its own state, never confused with empty.

// A jobs signal older than this is shown as stale (the worker polls every
// 500 ms by default; 30 s means something is wrong).
export const JOBS_FRESHNESS_THRESHOLD_SECONDS = 30;

export interface SignalMeta {
  readonly source: string;
  readonly observedAt: string;
  readonly ageSeconds: number;
  readonly freshness: "fresh" | "stale";
}

export function buildSignalMeta(
  source: string,
  observedAt: string,
  now: Date,
): SignalMeta {
  const ageSeconds = Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(observedAt)) / 1000),
  );
  return {
    source,
    observedAt,
    ageSeconds,
    freshness:
      ageSeconds <= JOBS_FRESHNESS_THRESHOLD_SECONDS ? "fresh" : "stale",
  };
}

export interface JobsQueryState {
  readonly status: "pending" | "error" | "success";
  readonly data?: ListJobsResult | undefined;
}

export type JobsViewModel =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "ready";
      readonly jobs: JobSummary[];
      readonly signal: SignalMeta;
    };

export function deriveJobsView(
  query: JobsQueryState,
  now: Date,
): JobsViewModel {
  if (query.status === "pending") return { kind: "loading" };
  if (query.status === "error" || !query.data) return { kind: "unavailable" };
  if (!query.data.ok) {
    return query.data.reason === "unauthenticated"
      ? { kind: "unauthenticated" }
      : { kind: "unavailable" };
  }
  if (query.data.jobs.length === 0) return { kind: "empty" };
  return {
    kind: "ready",
    jobs: query.data.jobs,
    signal: buildSignalMeta(query.data.source, query.data.observedAt, now),
  };
}

export interface JobDetailQueryState {
  readonly status: "pending" | "error" | "success";
  readonly data?: GetJobResult | undefined;
}

export type JobDetailViewModel =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not-found" }
  | {
      readonly kind: "ready";
      readonly job: JobDetail;
      readonly signal: SignalMeta;
    };

export function deriveJobDetailView(
  query: JobDetailQueryState,
  now: Date,
): JobDetailViewModel {
  if (query.status === "pending") return { kind: "loading" };
  if (query.status === "error" || !query.data) return { kind: "unavailable" };
  if (!query.data.ok) {
    if (query.data.reason === "not-found") return { kind: "not-found" };
    return query.data.reason === "unauthenticated"
      ? { kind: "unauthenticated" }
      : { kind: "unavailable" };
  }
  return {
    kind: "ready",
    job: query.data.job,
    signal: buildSignalMeta(query.data.source, query.data.observedAt, now),
  };
}
