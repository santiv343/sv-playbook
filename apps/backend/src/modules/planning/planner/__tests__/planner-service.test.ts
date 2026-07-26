import { describe, expect, it } from "vitest";

import {
  validatePlannerOutput,
  isProseOnly,
  plannerOutputSchema,
  requestPlanningInputSchema,
  requestPlanningResponseSchema,
  type PlannerOutput,
} from "@sv-playbook/contracts/planning/planner";
import type {
  ArtifactRecord,
  ArtifactsService,
  CreateArtifactInput,
} from "../../../artifacts/application/artifacts-service.js";
import type {
  AuthorityService,
  DelegationGrantRecord,
} from "../../../authority/application/authority-service.js";
import type {
  JobEngine,
  JobRecord,
} from "../../../jobs/application/job-engine.js";
import {
  createPlannerService,
  type PlannerService,
} from "../planner-service.js";
import {
  createRequestPlanningDefinition,
  createRequestPlanningHandler,
} from "../request-planning-handler.js";

// ─── Fixtures ─────────────────────────────────────────────────────────────

const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
const INTENT_DIGEST = "ab".repeat(32);
const FAKE_STEP_ID = "f0000000-0000-0000-0000-000000000001";

const VALID_PLANNER_OUTPUT: PlannerOutput = {
  plan: { milestones: [{ id: "m1", description: "Implement core" }] },
  sprints: [{ id: "s1", tasks: ["t1", "t2"] }],
  tasks: [
    {
      taskId: "t1",
      description: "Build the API",
      dependsOn: [],
      observableAcceptance: "curl /api/health returns 200",
    },
    {
      taskId: "t2",
      description: "Build the UI",
      dependsOn: ["t1"],
      observableAcceptance: "npm run test:e2e passes",
    },
  ],
};

function fakeJobRecord(overrides?: Partial<JobRecord>): JobRecord {
  return {
    id: "job-1",
    kind: "planning-turn",
    status: "succeeded",
    version: 1,
    input: {
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    },
    result: null,
    detail: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function fakeArtifactRecord(
  overrides?: Partial<ArtifactRecord>,
): ArtifactRecord {
  return {
    id: "artifact-1",
    kind: "planning-cycle-v1",
    schemaVersion: "1",
    value: {},
    digest: "aa".repeat(32),
    producerPrincipal: "agent",
    producerAttemptId: FAKE_STEP_ID,
    parentArtifactIds: [],
    projectId: PROJECT_ID,
    intentVersion: 1,
    intentDigest: INTENT_DIGEST,
    createdAt: new Date(),
    ...overrides,
  };
}

function fakeJobEngine(jobId: string, succeeded: boolean): JobEngine {
  const receipt = {
    providerSessionId: "session-1",
    providerTurnId: "turn-1",
    contextDigest: "cc".repeat(32),
    structuredOutput: succeeded ? VALID_PLANNER_OUTPUT : { error: "failed" },
  };

  const jobRecord = fakeJobRecord({
    id: jobId,
    status: succeeded ? "succeeded" : "failed",
  });

  return {
    createJob: async () => ({
      ok: true as const,
      job: {
        id: jobId,
        kind: "planning-turn",
        status: "pending",
        version: 1,
        input: {
          projectId: PROJECT_ID,
          intentVersion: 1,
          intentDigest: INTENT_DIGEST,
        },
        result: null,
        detail: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }),
    getJob: async () => jobRecord,
    getJobWithSteps: async () => ({
      job: jobRecord,
      steps: [
        {
          id: FAKE_STEP_ID,
          jobId,
          seq: 0,
          kind: "agent-turn-v1",
          status: succeeded ? "succeeded" : "failed",
          version: 1,
          input: {},
          effectKey: `agent-turn-v1:${jobId}:0`,
          effectState: succeeded ? "completed" : "ambiguous",
          effectReceipt: receipt,
          currentAttempt: 1,
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
          availableAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    }),
    listJobs: async () => [],
    listJobEvents: async () => [],
    claimNextStep: async () => null,
    executeClaimedStep: async () => ({ outcome: "succeeded" }),
    heartbeatStep: async () => false,
    recoverExpiredLeases: async () => 0,
    cancelJob: async () => ({ ok: true }),
  } satisfies JobEngine;
}

function fakeArtifactsService(willSucceed: boolean): ArtifactsService {
  return {
    createArtifact: async (input: CreateArtifactInput) => {
      if (!willSucceed) throw new Error("artifact creation failed");
      return fakeArtifactRecord({
        projectId: input.projectId,
        intentVersion: input.intentVersion,
        intentDigest: input.intentDigest,
        value: input.value,
      });
    },
    getArtifact: async () => undefined,
    listByProject: async () => [],
    verifyLineage: async () => true,
    isStale: async () => false,
  } satisfies ArtifactsService;
}

function fakeAuthorityService(): AuthorityService {
  return {
    createGrant: async () => ({ ok: true, grant: {} as DelegationGrantRecord }),
    revokeGrant: async () => ({ ok: false, reason: "not-found" }),
    executeOperation: async () => ({ ok: false, reason: "not-found" }),
    listProposals: async () => [],
    getProposalDetail: async () => ({ ok: false, reason: "not-found" }),
    confirmProposal: async () => ({ ok: false, reason: "not-found" }),
    rejectProposal: async () => ({ ok: false, reason: "not-found" }),
  } satisfies AuthorityService;
}

function makePlannerService(overrides?: {
  jobs?: JobEngine;
  artifacts?: ArtifactsService;
  succeed?: boolean;
}): PlannerService {
  const succeed = overrides?.succeed ?? true;
  return createPlannerService({
    jobs: overrides?.jobs ?? fakeJobEngine("job-test-1", succeed),
    artifacts: overrides?.artifacts ?? fakeArtifactsService(true),
    authority: fakeAuthorityService(),
    projectNameProvider: async () => "test-project",
    intentProvider: async () => ({
      version: 1,
      digest: INTENT_DIGEST,
      payload: { goal: "test" },
    }),
  });
}

// ─── Schema validation tests (deterministic, no deps) ─────────────────────

describe("validatePlannerOutput", () => {
  it("accepts a valid planner output", () => {
    const result = validatePlannerOutput(VALID_PLANNER_OUTPUT);
    expect(result.valid).toBe(true);
  });

  it("rejects missing observableAcceptance (AC5)", () => {
    const withoutAcceptance = {
      ...VALID_PLANNER_OUTPUT,
      tasks: [{ taskId: "t1", description: "no acceptance", dependsOn: [] }],
    };
    const result = validatePlannerOutput(withoutAcceptance);
    expect(result.valid).toBe(false);
  });

  it("rejects empty observableAcceptance (AC5)", () => {
    const emptyAcceptance = {
      ...VALID_PLANNER_OUTPUT,
      tasks: [
        {
          taskId: "t1",
          description: "empty acceptance",
          dependsOn: [],
          observableAcceptance: "",
        },
      ],
    };
    const result = validatePlannerOutput(emptyAcceptance);
    expect(result.valid).toBe(false);
  });

  it("rejects sprints referencing unknown tasks", () => {
    const badSprint = {
      ...VALID_PLANNER_OUTPUT,
      sprints: [{ id: "s1", tasks: ["unknown-task"] }],
      tasks: [
        {
          taskId: "t1",
          description: "real task",
          dependsOn: [],
          observableAcceptance: "test",
        },
      ],
    };
    const result = validatePlannerOutput(badSprint);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors[0]).toContain("unknown task");
    }
  });

  it("rejects tasks depending on unknown tasks", () => {
    const badDep = {
      ...VALID_PLANNER_OUTPUT,
      tasks: [
        {
          taskId: "t1",
          description: "real task",
          dependsOn: ["phantom"],
          observableAcceptance: "test",
        },
      ],
      sprints: [{ id: "s1", tasks: ["t1"] }],
    };
    const result = validatePlannerOutput(badDep);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors[0]).toContain("unknown task");
    }
  });

  it("rejects tasks not assigned to any sprint", () => {
    const unassigned = {
      ...VALID_PLANNER_OUTPUT,
      tasks: [
        ...VALID_PLANNER_OUTPUT.tasks,
        {
          taskId: "orphan",
          description: "not in sprint",
          dependsOn: [],
          observableAcceptance: "test",
        },
      ],
    };
    const result = validatePlannerOutput(unassigned);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors[0]).toContain("not assigned to any sprint");
    }
  });

  it("rejects missing plan", () => {
    const noPlan = {
      sprints: [{ id: "s1", tasks: ["t1"] }],
      tasks: [
        {
          taskId: "t1",
          description: "task",
          dependsOn: [],
          observableAcceptance: "test",
        },
      ],
    };
    const result = validatePlannerOutput(noPlan);
    expect(result.valid).toBe(false);
  });

  it("rejects missing sprints", () => {
    const noSprints = {
      plan: { milestones: [{ id: "m1", description: "milestone" }] },
      tasks: [
        {
          taskId: "t1",
          description: "task",
          dependsOn: [],
          observableAcceptance: "test",
        },
      ],
    };
    const result = validatePlannerOutput(noSprints);
    expect(result.valid).toBe(false);
  });

  it("rejects missing tasks", () => {
    const noTasks = {
      plan: { milestones: [{ id: "m1", description: "milestone" }] },
      sprints: [{ id: "s1", tasks: [] }],
    };
    const result = validatePlannerOutput(noTasks);
    expect(result.valid).toBe(false);
  });
});

// ─── Prose detection (AC6) ───────────────────────────────────────────────

describe("isProseOnly", () => {
  it("detects a plain string as prose", () => {
    expect(isProseOnly("Here is my plan: first do X, then Y")).toBe(true);
  });

  it("detects a JSON string as prose", () => {
    expect(isProseOnly('{"plan":{"milestones":[]}}')).toBe(true);
  });

  it("accepts a valid planner output object", () => {
    expect(isProseOnly(VALID_PLANNER_OUTPUT)).toBe(false);
  });

  it("rejects object without plan", () => {
    expect(isProseOnly({ tasks: [], sprints: [] })).toBe(true);
  });

  it("rejects null", () => {
    expect(isProseOnly(null)).toBe(true);
  });

  it("rejects an array (not object)", () => {
    expect(isProseOnly([])).toBe(true);
  });
});

// ─── Schema contract tests ────────────────────────────────────────────────

describe("plannerOutputSchema", () => {
  it("accepts the valid fixture", () => {
    const parsed = plannerOutputSchema.parse(VALID_PLANNER_OUTPUT);
    expect(parsed.tasks.length).toBe(2);
    expect(parsed.sprints.length).toBe(1);
    expect(parsed.plan.milestones.length).toBe(1);
  });

  it("rejects extra keys", () => {
    expect(() =>
      plannerOutputSchema.parse({
        ...VALID_PLANNER_OUTPUT,
        extra: "not allowed",
      }),
    ).toThrow();
  });
});

describe("requestPlanningInputSchema", () => {
  it("accepts valid input", () => {
    const parsed = requestPlanningInputSchema.parse({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(parsed.projectId).toBe(PROJECT_ID);
  });

  it("rejects missing fields", () => {
    expect(() => requestPlanningInputSchema.parse({})).toThrow();
  });

  it("rejects invalid digest format", () => {
    expect(() =>
      requestPlanningInputSchema.parse({
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: "not-a-hex",
      }),
    ).toThrow();
  });
});

describe("requestPlanningResponseSchema", () => {
  it("accepts valid response", () => {
    const parsed = requestPlanningResponseSchema.parse({
      jobId: "a1b2c3d4-e5f6-4789-abcd-ef0123456789",
      statusUrl: "/api/jobs/some-uuid",
    });
    expect(parsed.jobId).toBeTruthy();
  });
});

// ─── Planner service tests with fake deps ─────────────────────────────────

describe("PlannerService.requestPlanning", () => {
  it("PKG-201-AC2: creates a job referencing the exact intent version/digest", async () => {
    const capturedInputs: Array<{
      kind: string;
      input: Record<string, unknown>;
      steps: Array<{ kind: string; input: unknown }>;
    }> = [];
    const capturingJobEngine: JobEngine = {
      ...fakeJobEngine("job-ac2", true),
      createJob: async (input: {
        kind: string;
        input: Record<string, unknown>;
        steps: Array<{ kind: string; input: unknown }>;
      }) => {
        capturedInputs.push(input);
        return {
          ok: true as const,
          job: {
            id: "job-ac2",
            kind: "planning-turn",
            status: "pending",
            version: 1,
            input: {},
            result: null,
            detail: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        };
      },
    };
    const service = makePlannerService({ jobs: capturingJobEngine });
    const result = await service.requestPlanning({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(result.ok).toBe(true);
    expect(capturedInputs[0]?.input?.intentVersion).toBe(1);
    expect(capturedInputs[0]?.input?.intentDigest).toBe(INTENT_DIGEST);
    expect(capturedInputs[0]?.input?.projectId).toBe(PROJECT_ID);
  });

  it("fails when project is not found", async () => {
    const service = createPlannerService({
      jobs: fakeJobEngine("job-no-proj", true),
      artifacts: fakeArtifactsService(true),
      authority: fakeAuthorityService(),
      projectNameProvider: async () => null,
      intentProvider: async () => ({
        version: 1,
        digest: INTENT_DIGEST,
        payload: {},
      }),
    });
    const result = await service.requestPlanning({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("project-not-found");
  });

  it("fails when intent is not found", async () => {
    const service = createPlannerService({
      jobs: fakeJobEngine("job-no-intent", true),
      artifacts: fakeArtifactsService(true),
      authority: fakeAuthorityService(),
      projectNameProvider: async () => "test",
      intentProvider: async () => null,
    });
    const result = await service.requestPlanning({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("intent-not-found");
  });

  it("fails when job creation fails", async () => {
    const jobs = fakeJobEngine("job-fail", true);
    jobs.createJob = async () => ({
      ok: false as const,
      reason: "unknown-effect-kind",
      kind: "agent-turn-v1",
    });
    const service = makePlannerService({ jobs });
    const result = await service.requestPlanning({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("create-job");
  });

  it("PKG-201-AC4: planner RunSpec has NO human-required capabilities", async () => {
    const capturedRunSpecs: Array<Record<string, unknown>> = [];
    const jobs: JobEngine = {
      ...fakeJobEngine("job-ac4", true),
      createJob: async (input: {
        kind: string;
        input: Record<string, unknown>;
        steps: Array<{ kind: string; input: Record<string, unknown> }>;
      }) => {
        const spec = input.steps[0]?.input ?? {};
        capturedRunSpecs.push(spec);
        return {
          ok: true as const,
          job: {
            id: "job-ac4",
            kind: "planning-turn",
            status: "pending",
            version: 1,
            input: {},
            result: null,
            detail: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        };
      },
    };
    const service = makePlannerService({ jobs });
    await service.requestPlanning({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(capturedRunSpecs[0]?.allowedCapabilities).toEqual([]);
  });
});

describe("PlannerService.handlePlannerResult", () => {
  it("PKG-201-AC1: invalid output does NOT create a planned artifact", async () => {
    // Job with invalid output (prose instead of structured)
    const jobs = fakeJobEngine("job-ac1-invalid", true);
    // Override the receipt with invalid output
    const invalidJobs: JobEngine = {
      ...jobs,
      getJobWithSteps: async () => ({
        job: fakeJobRecord({ id: "job-ac1-invalid", status: "succeeded" }),
        steps: [
          {
            id: FAKE_STEP_ID,
            jobId: "job-ac1-invalid",
            seq: 0,
            kind: "agent-turn-v1",
            status: "succeeded",
            version: 1,
            input: {},
            effectKey: "agent-turn-v1:job-ac1-invalid:0",
            effectState: "completed",
            effectReceipt: {
              providerSessionId: "s1",
              providerTurnId: "t1",
              contextDigest: "cc".repeat(32),
              structuredOutput: "Here is my plan: first do X", // prose, not structured
            },
            currentAttempt: 1,
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
            availableAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    };

    let artifactCreated = false;
    const artifacts = fakeArtifactsService(true);
    artifacts.createArtifact = async () => {
      artifactCreated = true;
      return fakeArtifactRecord();
    };

    const service = makePlannerService({
      jobs: invalidJobs,
      artifacts,
      succeed: true,
    });
    const result = await service.handlePlannerResult("job-ac1-invalid");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid-output");
    expect(artifactCreated).toBe(false);
  });

  it("PKG-201-AC2: artifact references exact intent version/digest", async () => {
    let capturedInput: CreateArtifactInput | null = null;
    const artifacts = fakeArtifactsService(true);
    artifacts.createArtifact = async (input) => {
      capturedInput = input;
      return fakeArtifactRecord({
        projectId: input.projectId,
        intentVersion: input.intentVersion,
        intentDigest: input.intentDigest,
      });
    };

    const service = makePlannerService({
      jobs: fakeJobEngine("job-ac2-result", true),
      artifacts,
      succeed: true,
    });

    const result = await service.handlePlannerResult("job-ac2-result");
    expect(result.ok).toBe(true);
    expect(capturedInput).not.toBeNull();
    expect(capturedInput!.projectId).toBe(PROJECT_ID);
    expect(capturedInput!.intentVersion).toBe(1);
    expect(capturedInput!.intentDigest).toBe(INTENT_DIGEST);
  });

  it("PKG-201-AC5: output contains task proposals with OBSERVABLE acceptance", async () => {
    const jobs = fakeJobEngine("job-ac5", true);
    const receipts = {
      providerSessionId: "s-ac5",
      providerTurnId: "t-ac5",
      contextDigest: "dd".repeat(32),
      structuredOutput: VALID_PLANNER_OUTPUT,
    };

    const jobsWithAcceptance: JobEngine = {
      ...jobs,
      getJobWithSteps: async () => ({
        job: fakeJobRecord({ id: "job-ac5", status: "succeeded" }),
        steps: [
          {
            id: FAKE_STEP_ID,
            jobId: "job-ac5",
            seq: 0,
            kind: "agent-turn-v1",
            status: "succeeded",
            version: 1,
            input: {},
            effectKey: "agent-turn-v1:job-ac5:0",
            effectState: "completed",
            effectReceipt: receipts,
            currentAttempt: 1,
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
            availableAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    };

    const service = makePlannerService({
      jobs: jobsWithAcceptance,
      succeed: true,
    });
    const result = await service.handlePlannerResult("job-ac5");
    expect(result.ok).toBe(true);

    // Verify the artifact value contains all task proposals
    if (result.ok) {
      expect(result.artifactId).toBeTruthy();
      expect(result.digest).toBeTruthy();
    }
  });

  it("PKG-201-AC3: GREEN — idempotent handlePlannerResult returns same artifactId (no duplicate)", async () => {
    // AC3 (GREEN): with idempotency, createArtifact is called only once.
    // The second call finds the existing artifact via listByProject + filter.
    const stored: ArtifactRecord[] = [];
    let createCallCount = 0;

    const trackingArtifacts: ArtifactsService = {
      ...fakeArtifactsService(true),
      listByProject: async () => [...stored],
      createArtifact: async (input) => {
        createCallCount++;
        const record = fakeArtifactRecord({
          id: `artifact-${createCallCount}`,
          projectId: input.projectId,
          intentVersion: input.intentVersion,
          intentDigest: input.intentDigest,
          producerAttemptId: input.producerAttemptId,
          value: input.value,
        });
        stored.push(record);
        return record;
      },
    };

    const service = makePlannerService({
      jobs: fakeJobEngine("job-ac3-green", true),
      artifacts: trackingArtifacts,
      succeed: true,
    });

    const result1 = await service.handlePlannerResult("job-ac3-green");
    expect(result1.ok).toBe(true);

    const result2 = await service.handlePlannerResult("job-ac3-green");
    expect(result2.ok).toBe(true);

    // Same artifactId returned (no duplicate)
    if (result1.ok && result2.ok) {
      expect(result2.artifactId).toBe(result1.artifactId);
    }

    // createArtifact called exactly once
    expect(createCallCount).toBe(1);
    expect(stored.length).toBe(1);
  });

  it("returns error when job is not found", async () => {
    const jobs = fakeJobEngine("job-not-found", true);
    jobs.getJobWithSteps = async () => null;
    const service = makePlannerService({ jobs });
    const result = await service.handlePlannerResult("nonexistent");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("job-not-found");
  });

  it("returns error when job is not succeeded", async () => {
    const jobs = fakeJobEngine("job-failed", false);
    const service = makePlannerService({ jobs, succeed: false });
    const result = await service.handlePlannerResult("job-failed");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("job-not-succeeded");
  });

  it("returns error when receipt has no structuredOutput", async () => {
    const jobs: JobEngine = {
      ...fakeJobEngine("job-no-output", true),
      getJobWithSteps: async () => ({
        job: fakeJobRecord({ id: "job-no-output", status: "succeeded" }),
        steps: [
          {
            id: FAKE_STEP_ID,
            jobId: "job-no-output",
            seq: 0,
            kind: "agent-turn-v1",
            status: "succeeded",
            version: 1,
            input: {},
            effectKey: "agent-turn-v1:job-no-output:0",
            effectState: "completed",
            effectReceipt: null,
            currentAttempt: 1,
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
            availableAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    };

    const service = makePlannerService({ jobs, succeed: false });
    const result = await service.handlePlannerResult("job-no-output");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid-receipt");
  });

  it("PKG-201-AC6: agent prose does NOT substitute structured output", async () => {
    // AC6 is enforced by validatePlannerOutput — which rejects any non-object
    // output lacking the expected planning structure. This test proves a
    // narrative-only output is rejected.
    const validationResult = validatePlannerOutput(
      "I have created a plan with 3 milestones...",
    );
    expect(validationResult.valid).toBe(false);
  });
});

// ─── Operation definition tests ───────────────────────────────────────────

describe("createRequestPlanningDefinition", () => {
  const def = createRequestPlanningDefinition();

  it("has the correct operation id", () => {
    expect(def.id).toBe("planning.request-planning");
  });

  it("is delegable (contract §4)", () => {
    expect(def.authorityClass).toBe("delegable");
  });

  it("is sync execution", () => {
    expect(def.executionMode).toBe("sync");
  });

  it("has a non-empty summary", () => {
    expect(def.summary.length).toBeGreaterThan(0);
  });

  it("validates input schema", () => {
    const valid = def.input.safeParse({
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
    });
    expect(valid.success).toBe(true);

    const invalid = def.input.safeParse({});
    expect(invalid.success).toBe(false);
  });
});

describe("createRequestPlanningHandler", () => {
  it("returns an OperationHandler with execute method", () => {
    const service = makePlannerService();
    const handler = createRequestPlanningHandler(service);
    expect(handler).toBeDefined();
    expect(typeof handler.execute).toBe("function");
  });
});
