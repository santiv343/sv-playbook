import type {
  HealthChecks,
  ProblemDetails,
} from "@sv-playbook/contracts/health";

// Query-state projections consumed by the view-model derivation. They mirror
// the subset of TanStack Query state the page needs, so the derivation stays
// pure and testable without a QueryClient.
export interface LiveQueryState {
  status: "pending" | "error" | "success";
}

export type ReadyResult =
  | {
      ok: true;
      data: {
        status: "ready";
        checks: HealthChecks;
        observedAt: string;
      };
    }
  | { ok: false; problem: ProblemDetails };

export interface ReadyQueryState {
  status: "pending" | "error" | "success";
  data?: ReadyResult | undefined;
}

export type HealthViewModel =
  | { kind: "loading" }
  | { kind: "ready"; observedAt: string }
  | { kind: "degraded"; checks: HealthChecks; observedAt: string }
  | { kind: "unavailable" };

// Derives the single visible health state. Invariants:
// - unavailable (backend unreachable, or ready fails without a typed
//   problem body) is never rendered as healthy;
// - ready requires live success AND a 200 ready body;
// - a problem body maps to degraded (live, not ready) with its checks.
export function deriveHealthView(
  live: LiveQueryState,
  ready: ReadyQueryState,
): HealthViewModel {
  if (live.status === "error") return { kind: "unavailable" };
  if (live.status === "pending") return { kind: "loading" };

  if (ready.status === "error") return { kind: "unavailable" };
  if (ready.status === "pending" || !ready.data) return { kind: "loading" };

  if (ready.data.ok) {
    return { kind: "ready", observedAt: ready.data.data.observedAt };
  }
  return {
    kind: "degraded",
    checks: ready.data.problem.checks ?? {
      config: "failed",
      database: "failed",
      migrations: "failed",
    },
    observedAt: ready.data.problem.observedAt ?? new Date().toISOString(),
  };
}
