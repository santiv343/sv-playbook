import type { GetDeliveryTimelineResult } from "./delivery-api.js";

// PKG-304: View model for delivery timeline
// Derives human-readable states and signals from the delivery pipeline.
//
// Key insight: the UI lifecycle progresses through distinct phases:
// 1. Workspace ready: task is `running` with workspace
// 2. Implementer working: currentAttempt exists and is still running
// 3. Candidate created: candidate exists (implementer pushed code)
// 4. Verifying: verify job is running
// 5. Verified: verify job succeeded/failed
// 6. In review: review started
// 7. Integrating: integration job is running
// 8. Integrated: integration succeeded (target has the code)
// 9. Completed: task is marked completed
//
// AC2: "Integrado" vs "Completado" MUST be visually distinct
// AC3: "unavailable" must never render as green/zero
// AC4: raw agent output must be marked as unverified

export type DeliveryPhase =
  | "loading"
  | "unavailable"
  | "not-found"
  | "unauthenticated"
  | "not-started" // task ready but no workspace yet
  | "workspace-ready" // workspace exists, waiting for implementer
  | "implementing" // job running
  | "candidate-created" // code pushed, awaiting verify
  | "verifying" // verify job running
  | "verify-failed" // verify job failed
  | "verified" // verify succeeded, awaiting review
  | "reviewing" // review in progress
  | "review-rejected" // reviewer rejected
  | "integrating" // integration job running
  | "integrated" // code in target, not yet marked complete
  | "completed"; // task marked complete

export interface VerifyStateInfo {
  readonly status: "not-started" | "running" | "succeeded" | "failed";
  readonly hasRawOutput: boolean;
  readonly isAgentAssertion: boolean; // AC4: raw agent output?
  readonly agentOutput: unknown; // raw, unverified
  readonly mechanicalReceipt: unknown; // mechanical verification result
}

export interface ReviewStateInfo {
  readonly status:
    | "not-started"
    | "in-progress"
    | "approved"
    | "rejected"
    | "changes-requested";
  readonly verdict: "approved" | "changes-requested" | "rejected" | null;
  readonly reason: string | null;
}

export interface IntegrationStateInfo {
  readonly status: "not-started" | "in-progress" | "completed" | "failed"; // job execution status
  readonly outcome:
    | "integrated"
    | "already-integrated"
    | "target-moved"
    | "rejected"
    | "ambiguous"
    | null; // canonical outcome (contract §7)
  readonly hasReceipt: boolean;
  readonly receipt: unknown;
}

export interface SignalInfo {
  readonly source: string;
  readonly observedAt: string;
  readonly ageSeconds: number;
  readonly freshness: "fresh" | "stale";
}

export interface DeliveryViewModel {
  readonly kind:
    "loading" | "unavailable" | "not-found" | "unauthenticated" | "ready";
}

export interface DeliveryViewModelReady extends DeliveryViewModel {
  readonly kind: "ready";
  readonly taskId: string;
  readonly taskTitle: string;
  readonly phase: DeliveryPhase;
  readonly hasWorkspace: boolean;
  readonly isImplementing: boolean;
  readonly hasCandidate: boolean;
  readonly verify: VerifyStateInfo;
  readonly review: ReviewStateInfo;
  readonly integration: IntegrationStateInfo;
  readonly isIntegrated: boolean; // AC2: distinguish from completed
  readonly isCompleted: boolean;
  readonly signal: SignalInfo;
}

export function deriveDeliveryViewModel(
  queryState: {
    status: "pending" | "error" | "success";
    data?: GetDeliveryTimelineResult | undefined;
  },
  now: Date,
): DeliveryViewModel {
  if (queryState.status === "pending") {
    return { kind: "loading" };
  }
  if (queryState.status === "error" || !queryState.data) {
    return { kind: "unavailable" };
  }

  const data = queryState.data;

  if (!data.ok) {
    if (data.reason === "unauthenticated") return { kind: "unauthenticated" };
    if (data.reason === "not-found") return { kind: "not-found" };
    return { kind: "unavailable" };
  }

  if (!data.timeline) {
    // Task exists but no delivery timeline yet (not in delivery pipeline)
    return { kind: "unavailable" };
  }

  const timeline = data.timeline;
  const nowTime = now.getTime();
  const observedTime = new Date(data.observedAt).getTime();
  const ageSeconds = Math.floor((nowTime - observedTime) / 1000);
  const freshness = ageSeconds < 60 ? "fresh" : "stale";

  // Derive phase from the pipeline state. Task status takes precedence.
  let phase: DeliveryPhase = "not-started";

  // Task-level status takes precedence
  if (timeline.taskStatus === "completed") {
    phase = "completed";
  } else if (timeline.taskStatus === "integrated") {
    phase = "integrated"; // AC2: integrated but not yet completed
  } else if (timeline.taskStatus === "integrating") {
    phase = "integrating";
  } else if (!timeline.workspace) {
    phase = "not-started";
  } else if (!timeline.currentAttempt) {
    phase = "workspace-ready";
  } else if (timeline.currentAttempt.jobStatus === "running") {
    phase = "implementing";
  } else if (
    timeline.verify.verifyJobId &&
    timeline.verify.verifyStatus === "running"
  ) {
    phase = "verifying";
  } else if (timeline.verify.verifyStatus === "failed") {
    phase = "verify-failed";
  } else if (
    timeline.verify.verifyStatus === "succeeded" &&
    !timeline.review.reviewId
  ) {
    phase = "verified";
  } else if (timeline.review.reviewId && !timeline.review.reviewVerdict) {
    phase = "reviewing";
  } else if (timeline.review.reviewVerdict === "rejected") {
    phase = "review-rejected";
  } else if (
    timeline.integration.integrationJobId &&
    timeline.integration.integrationStatus === "running"
  ) {
    phase = "integrating";
  } else if (timeline.integration.integrationStatus === "succeeded") {
    phase = "integrated"; // integrated job succeeded, awaiting completion
  } else if (timeline.candidate) {
    phase = "candidate-created"; // job done but verify not started
  }

  // AC4: distinguish raw agent assertion from mechanical receipt
  const verifyIsAgentAssertion = timeline.verify.verifyOutputIsAgent;
  const verifyHasOutput = !!timeline.verify.verifyOutput;

  let verifyStatus: "not-started" | "running" | "succeeded" | "failed" =
    "not-started";
  if (timeline.verify.verifyJobId) {
    if (timeline.verify.verifyStatus === "running") verifyStatus = "running";
    else if (timeline.verify.verifyStatus === "succeeded")
      verifyStatus = "succeeded";
    else if (timeline.verify.verifyStatus === "failed") verifyStatus = "failed";
  }

  let reviewStatus:
    | "not-started"
    | "in-progress"
    | "approved"
    | "rejected"
    | "changes-requested" = "not-started";
  if (timeline.review.reviewId) {
    if (!timeline.review.reviewVerdict) reviewStatus = "in-progress";
    else if (timeline.review.reviewVerdict === "approved")
      reviewStatus = "approved";
    else if (timeline.review.reviewVerdict === "rejected")
      reviewStatus = "rejected";
    else if (timeline.review.reviewVerdict === "changes-requested")
      reviewStatus = "changes-requested";
  }

  let integrationStatus:
    "not-started" | "in-progress" | "completed" | "failed" = "not-started";
  if (timeline.integration.integrationJobId) {
    if (timeline.integration.integrationStatus === "running")
      integrationStatus = "in-progress";
    else if (timeline.integration.integrationStatus === "succeeded")
      integrationStatus = "completed";
    else if (timeline.integration.integrationStatus === "failed")
      integrationStatus = "failed";
  }

  const view: DeliveryViewModelReady = {
    kind: "ready",
    taskId: timeline.taskId,
    taskTitle: timeline.taskTitle,
    phase,
    hasWorkspace: !!timeline.workspace,
    isImplementing: timeline.currentAttempt?.jobStatus === "running",
    hasCandidate: !!timeline.candidate,
    verify: {
      status: verifyStatus,
      hasRawOutput: verifyHasOutput,
      isAgentAssertion: verifyIsAgentAssertion, // AC4
      agentOutput: timeline.verify.verifyOutput,
      mechanicalReceipt: null, // TODO: add mechanical verification data
    },
    review: {
      status: reviewStatus,
      verdict: timeline.review.reviewVerdict,
      reason: timeline.review.reviewReason,
    },
    integration: {
      status: integrationStatus,
      outcome: timeline.integration.integrationOutcome, // canonical outcome (contract §7)
      hasReceipt: !!timeline.integration.integrationReceipt,
      receipt: timeline.integration.integrationReceipt,
    },
    isIntegrated: phase === "integrated", // AC2: distinguish from completed
    isCompleted: phase === "completed",
    signal: {
      source: data.source,
      observedAt: data.observedAt,
      ageSeconds,
      freshness,
    },
  };

  return view;
}
