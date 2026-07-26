import { describe, expect, it } from "vitest";

import type {
  ClaimedStep,
  JobEngine,
  StepExecutionOutcome,
} from "../../modules/jobs/application/job-engine.js";
import { createWorkerLoop } from "./worker-loop.js";

// PKG-209: the onStepOutcome hook the composition root uses to turn a
// succeeded planning-turn job into a planned artifact, without a second
// engine/worker loop (PKG-101-AC7 stays satisfied — see app.ts).

function fakeClaimedStep(kind: string): ClaimedStep {
  return {
    job: {
      id: "job-1",
      kind,
      status: "running",
      version: 1,
      detail: null,
      input: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    } as ClaimedStep["job"],
    step: {
      id: "step-1",
      jobId: "job-1",
      kind: "agent-turn-v1",
      status: "running",
    } as ClaimedStep["step"],
    leaseMs: 30_000,
  };
}

function fakeEngine(claimed: ClaimedStep | null): JobEngine {
  let claimedOnce = claimed;
  return {
    createJob: async () => {
      throw new Error("not exercised");
    },
    getJob: async () => null,
    getJobWithSteps: async () => null,
    listJobs: async () => [],
    listJobEvents: async () => [],
    claimNextStep: async () => {
      const value = claimedOnce;
      claimedOnce = null; // one tick of work, then idle forever
      return value;
    },
    executeClaimedStep: async () => ({ outcome: "succeeded" }),
    heartbeatStep: async () => true,
    recoverExpiredLeases: async () => 0,
    cancelJob: async () => {
      throw new Error("not exercised");
    },
  };
}

describe("worker-loop onStepOutcome (PKG-209)", () => {
  it("invokes the observer with the claimed step and outcome after a successful execution", async () => {
    const claimed = fakeClaimedStep("planning-turn");
    const engine = fakeEngine(claimed);
    const seen: { claimed: ClaimedStep; outcome: StepExecutionOutcome }[] = [];

    const worker = createWorkerLoop({
      engine,
      onStepOutcome: async (c, outcome) => {
        seen.push({ claimed: c, outcome });
      },
    });

    const didWork = await worker.tickOnce();

    expect(didWork).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.claimed.job.kind).toBe("planning-turn");
    expect(seen[0]!.outcome).toEqual({ outcome: "succeeded" });
  });

  it("a throwing observer does not break the tick (PRINCIPLE-010: no dead ends)", async () => {
    const engine = fakeEngine(fakeClaimedStep("planning-turn"));
    const worker = createWorkerLoop({
      engine,
      onStepOutcome: async () => {
        throw new Error("observer blew up");
      },
    });

    await expect(worker.tickOnce()).resolves.toBe(true);
  });

  it("does not invoke the observer when no step was claimed", async () => {
    const engine = fakeEngine(null);
    let invoked = false;
    const worker = createWorkerLoop({
      engine,
      onStepOutcome: async () => {
        invoked = true;
      },
    });

    const didWork = await worker.tickOnce();

    expect(didWork).toBe(false);
    expect(invoked).toBe(false);
  });
});
