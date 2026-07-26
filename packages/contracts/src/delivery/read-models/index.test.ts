import { describe, it, expect } from "vitest";
import {
  deliveryTimelineSchema,
  getDeliveryTimelineResponseSchema,
  type DeliveryTimeline,
  DELIVERY_SIGNAL_SOURCE,
} from "./index.js";

describe("delivery read-model contracts", () => {
  it("parses a complete delivery timeline fixture", () => {
    const fixture: DeliveryTimeline = {
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      projectId: "550e8400-e29b-41d4-a716-446655440001",
      taskTitle: "Implement feature X",
      taskStatus: "integrating",
      workspace: {
        id: "ws-123",
        taskId: "550e8400-e29b-41d4-a716-446655440000",
        path: "/tmp/workspace-123",
        createdAt: new Date().toISOString(),
      },
      currentAttempt: {
        jobId: "550e8400-e29b-41d4-a716-446655440010",
        attemptNumber: 1,
        jobStatus: "running",
        currentAttempt: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      candidate: {
        candidateId: "550e8400-e29b-41d4-a716-446655440011",
        taskId: "550e8400-e29b-41d4-a716-446655440000",
        baseSha: "a".repeat(40),
        expectedTargetSha: "b".repeat(40),
        candidateSha: "c".repeat(40),
        diffDigest: "digest-123",
        createdAt: new Date().toISOString(),
      },
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "succeeded",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: new Date().toISOString(),
        verifyOutput: { summary: "All checks passed" },
        verifyOutputIsAgent: false,
      },
      review: {
        reviewId: "550e8400-e29b-41d4-a716-446655440013",
        reviewerRole: "reviewer",
        reviewVerdict: "approved",
        reviewReason: "Implementation looks good",
        reviewStartedAt: new Date().toISOString(),
        reviewCompletedAt: new Date().toISOString(),
      },
      integration: {
        integrationJobId: "550e8400-e29b-41d4-a716-446655440014",
        integrationStatus: "succeeded",
        integrationStartedAt: new Date().toISOString(),
        integrationCompletedAt: new Date().toISOString(),
        integrationReceipt: { ff: true, newHead: "d".repeat(40) },
        integrationOutcome: "integrated",
      },
      completion: {
        taskCompletionReceiptId: "550e8400-e29b-41d4-a716-446655440015",
        taskStatus: "completed",
        completedAt: new Date().toISOString(),
      },
      observedAt: new Date().toISOString(),
    };

    const result = deliveryTimelineSchema.safeParse(fixture);
    expect(result.success).toBe(true);
  });

  it("parses an early-stage timeline with nulls", () => {
    const fixture: DeliveryTimeline = {
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      projectId: "550e8400-e29b-41d4-a716-446655440001",
      taskTitle: "Implement feature X",
      taskStatus: "ready",
      workspace: null,
      currentAttempt: null,
      candidate: null,
      verify: {
        verifyJobId: null,
        verifyStatus: null,
        verifyStartedAt: null,
        verifyCompletedAt: null,
        verifyOutput: null,
        verifyOutputIsAgent: false,
      },
      review: {
        reviewId: null,
        reviewerRole: null,
        reviewVerdict: null,
        reviewReason: null,
        reviewStartedAt: null,
        reviewCompletedAt: null,
      },
      integration: {
        integrationJobId: null,
        integrationStatus: null,
        integrationStartedAt: null,
        integrationCompletedAt: null,
        integrationReceipt: null,
        integrationOutcome: null,
      },
      completion: {
        taskCompletionReceiptId: null,
        taskStatus: "ready",
        completedAt: null,
      },
      observedAt: new Date().toISOString(),
    };

    const result = deliveryTimelineSchema.safeParse(fixture);
    expect(result.success).toBe(true);
  });

  it("parses API response with signal metadata", () => {
    const response = {
      source: DELIVERY_SIGNAL_SOURCE,
      observedAt: new Date().toISOString(),
      timeline: null,
    };

    const result = getDeliveryTimelineResponseSchema.safeParse(response);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.source).toBe(DELIVERY_SIGNAL_SOURCE);
    }
  });
});
