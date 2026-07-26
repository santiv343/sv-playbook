import type {
  ClaimedStep,
  JobEngine,
  StepExecutionOutcome,
} from "../../modules/jobs/application/job-engine.js";

// The single worker loop (PKG-101, contract §12/§21): the ONLY consumer of
// the engine's system-only capabilities (AC7, gated by single-engine.test).
// Polling is the authoritative wake-up mechanism; LISTEN/NOTIFY may later
// optimize the wake-up, never replace the poll. Each tick: sweep expired
// leases (restart recovery), claim one step under a lease, execute it while
// heartbeating. A tick error (e.g. Postgres down) backs off one poll
// interval and the loop continues — degraded, never a dead end.

export interface WorkerTimings {
  readonly pollIntervalMs: number;
  readonly leaseMs: number;
  readonly heartbeatMs: number;
}

// The authored defaults (lease timings are configurable per deployment via
// createWorkerLoop deps; these are the v1 production values). The lease
// must outlive several heartbeats, or a slow heartbeat would reap a live
// attempt.
export const DEFAULT_WORKER_TIMINGS: WorkerTimings = {
  pollIntervalMs: 500,
  leaseMs: 30_000,
  heartbeatMs: 10_000,
};

export interface WorkerLoopDeps {
  readonly engine: JobEngine;
  readonly timings?: WorkerTimings;
  readonly workerId?: string;
  // S2 (PKG-209): a step-outcome observer, invoked after a claimed step
  // finishes executing (any outcome). This is NOT a second engine/worker
  // loop (PKG-101-AC7 stays satisfied — there is still exactly one
  // claim/execute cycle); it is a read-only notification the SAME loop
  // emits so composition-root code can react to job-kind-specific
  // completion (e.g. turning a succeeded planning-turn job into a planned
  // artifact) without a second poller. A throwing/rejecting observer never
  // breaks the loop — it is degraded, logged-nowhere-here, and the next
  // tick continues (PRINCIPLE-010: no dead ends).
  readonly onStepOutcome?: (
    claimed: ClaimedStep,
    outcome: StepExecutionOutcome,
  ) => Promise<void>;
}

export interface WorkerLoop {
  readonly workerId: string;
  // One recovery + claim + execute cycle. Returns true when a step was
  // claimed and executed this tick. Exported for tests and for a future
  // cron-style driver; the loop itself is the only production caller.
  tickOnce(): Promise<boolean>;
  start(): void;
  stop(): Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

export function createWorkerLoop(deps: WorkerLoopDeps): WorkerLoop {
  const timings = deps.timings ?? DEFAULT_WORKER_TIMINGS;
  if (timings.leaseMs <= timings.heartbeatMs) {
    throw new Error("worker timings invalid: leaseMs must exceed heartbeatMs");
  }
  const workerId = deps.workerId ?? `worker-${crypto.randomUUID()}`;

  let running = false;
  let inFlight: Promise<void> | undefined;

  async function tickOnce(): Promise<boolean> {
    await deps.engine.recoverExpiredLeases();
    const claimed = await deps.engine.claimNextStep(workerId, timings.leaseMs);
    if (!claimed) return false;
    const stopHeartbeat = startHeartbeat(claimed.step.id);
    let outcome: StepExecutionOutcome;
    try {
      outcome = await deps.engine.executeClaimedStep(workerId, claimed);
    } finally {
      stopHeartbeat();
    }
    if (deps.onStepOutcome) {
      try {
        await deps.onStepOutcome(claimed, outcome);
      } catch {
        // Degraded: the step itself already committed/failed correctly;
        // a failing observer must never roll that back or crash the loop.
      }
    }
    return true;
  }

  // Keeps the lease alive while an effect runs longer than one heartbeat.
  // A lost heartbeat (cancel/expiry) stops the beating; the execution's
  // completion CAS is the authority that resolves the race.
  function startHeartbeat(stepId: string): () => void {
    let stopped = false;
    const timer = setInterval(() => {
      if (stopped) return;
      deps.engine
        .heartbeatStep(workerId, stepId, timings.leaseMs)
        .then((extended) => {
          if (!extended) stopped = true;
        })
        .catch(() => {
          // Transient (Postgres blip): the next interval retries; the lease
          // expiry sweep is the honest backstop.
        });
    }, timings.heartbeatMs);
    timer.unref();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  function start(): void {
    if (running) return;
    running = true;
    inFlight = (async () => {
      while (running) {
        let didWork: boolean;
        try {
          didWork = await tickOnce();
        } catch {
          // Degraded tick (Postgres down, transient deadlock abort): back
          // off one interval and continue; readiness already reports the
          // database state, and the next tick self-heals.
          didWork = false;
        }
        if (!running) break;
        if (!didWork) {
          await sleep(timings.pollIntervalMs);
        }
      }
    })();
  }

  async function stop(): Promise<void> {
    running = false;
    await inFlight;
  }

  return { workerId, tickOnce, start, stop };
}
