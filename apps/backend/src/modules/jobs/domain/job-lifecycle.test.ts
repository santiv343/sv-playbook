import { JOB_STATUSES, JOB_STEP_STATUSES } from "@sv-playbook/contracts/jobs";
import { describe, expect, it } from "vitest";

import {
  assertLegalJobStepTransition,
  assertLegalJobTransition,
  IllegalJobTransitionError,
  isLegalJobStepTransition,
  isLegalJobTransition,
  JOB_STEP_TRANSITIONS,
  JOB_TRANSITIONS,
  TERMINAL_JOB_STATUSES,
  TERMINAL_JOB_STEP_STATUSES,
} from "./job-lifecycle.js";

// The transition tables are the single authored source of legal lifecycle
// moves (contract §7). The engine validates every transition against them
// and Postgres re-checks the canonical status sets.

describe("transition tables cover exactly the canonical states", () => {
  it("every Job status has a transition entry and no extras", () => {
    expect(Object.keys(JOB_TRANSITIONS).sort()).toEqual(
      [...JOB_STATUSES].sort(),
    );
    for (const targets of Object.values(JOB_TRANSITIONS)) {
      for (const target of targets) {
        expect(JOB_STATUSES).toContain(target);
      }
    }
  });

  it("every JobStep status has a transition entry and no extras", () => {
    expect(Object.keys(JOB_STEP_TRANSITIONS).sort()).toEqual(
      [...JOB_STEP_STATUSES].sort(),
    );
    for (const targets of Object.values(JOB_STEP_TRANSITIONS)) {
      for (const target of targets) {
        expect(JOB_STEP_STATUSES).toContain(target);
      }
    }
  });

  it("terminal states are exactly succeeded | failed | cancelled with no outgoing moves", () => {
    expect([...TERMINAL_JOB_STATUSES].sort()).toEqual(
      ["cancelled", "failed", "succeeded"].sort(),
    );
    expect([...TERMINAL_JOB_STEP_STATUSES].sort()).toEqual(
      ["cancelled", "failed", "succeeded"].sort(),
    );
    for (const status of TERMINAL_JOB_STATUSES) {
      expect(JOB_TRANSITIONS[status]).toEqual([]);
    }
    for (const status of TERMINAL_JOB_STEP_STATUSES) {
      expect(JOB_STEP_TRANSITIONS[status]).toEqual([]);
    }
  });
});

describe("job transitions", () => {
  it("allows the engine v1 lifecycle", () => {
    expect(isLegalJobTransition("pending", "running")).toBe(true);
    expect(isLegalJobTransition("running", "succeeded")).toBe(true);
    expect(isLegalJobTransition("running", "failed")).toBe(true);
    expect(isLegalJobTransition("running", "blocked")).toBe(true);
    expect(isLegalJobTransition("running", "waiting-human")).toBe(true);
    expect(isLegalJobTransition("waiting-human", "running")).toBe(true);
    expect(isLegalJobTransition("blocked", "pending")).toBe(true);
    expect(isLegalJobTransition("pending", "cancelled")).toBe(true);
    expect(isLegalJobTransition("running", "cancelled")).toBe(true);
    expect(isLegalJobTransition("blocked", "cancelled")).toBe(true);
  });

  it("rejects backwards and out-of-thin-air moves", () => {
    expect(isLegalJobTransition("succeeded", "running")).toBe(false);
    expect(isLegalJobTransition("failed", "pending")).toBe(false);
    expect(isLegalJobTransition("cancelled", "running")).toBe(false);
    expect(isLegalJobTransition("pending", "succeeded")).toBe(false);
    expect(isLegalJobTransition("succeeded", "succeeded")).toBe(false);
  });
});

describe("job step transitions", () => {
  it("allows claim, expiry requeue, outcomes and cancellation", () => {
    expect(isLegalJobStepTransition("pending", "claimed")).toBe(true);
    expect(isLegalJobStepTransition("claimed", "running")).toBe(true);
    expect(isLegalJobStepTransition("claimed", "pending")).toBe(true); // lease expired
    expect(isLegalJobStepTransition("running", "pending")).toBe(true); // lease expired
    expect(isLegalJobStepTransition("running", "succeeded")).toBe(true);
    expect(isLegalJobStepTransition("running", "failed")).toBe(true);
    expect(isLegalJobStepTransition("running", "blocked")).toBe(true);
    expect(isLegalJobStepTransition("blocked", "pending")).toBe(true); // typed reconciliation requeue
    expect(isLegalJobStepTransition("pending", "cancelled")).toBe(true);
    expect(isLegalJobStepTransition("claimed", "cancelled")).toBe(true);
    expect(isLegalJobStepTransition("running", "cancelled")).toBe(true);
  });

  it("rejects illegal moves", () => {
    expect(isLegalJobStepTransition("pending", "running")).toBe(false);
    expect(isLegalJobStepTransition("succeeded", "pending")).toBe(false);
    expect(isLegalJobStepTransition("failed", "claimed")).toBe(false);
    expect(isLegalJobStepTransition("cancelled", "pending")).toBe(false);
  });
});

describe("assert helpers throw the typed error", () => {
  it("illegal job transition throws IllegalJobTransitionError", () => {
    expect(() => assertLegalJobTransition("succeeded", "running")).toThrow(
      IllegalJobTransitionError,
    );
    expect(() => assertLegalJobTransition("pending", "running")).not.toThrow();
  });

  it("illegal step transition throws IllegalJobTransitionError", () => {
    expect(() => assertLegalJobStepTransition("failed", "claimed")).toThrow(
      IllegalJobTransitionError,
    );
    expect(() =>
      assertLegalJobStepTransition("pending", "claimed"),
    ).not.toThrow();
  });
});
