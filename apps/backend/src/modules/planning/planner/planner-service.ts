import {
  AGENT_TURN_KIND,
  type RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import {
  validatePlannerOutput,
  type PlannerOutput,
  type RequestPlanningInput,
} from "@sv-playbook/contracts/planning/planner";

import type {
  ArtifactsService,
  CreateArtifactInput,
} from "../../artifacts/application/artifacts-service.js";
import type { AuthorityService } from "../../authority/application/authority-service.js";
import type { JobEngine } from "../../jobs/application/job-engine.js";
import {
  compilePlannerContextPack,
  type PlannerContextResult,
} from "./planner-context-pack.js";
import { PLANNER_ROLE_NAME } from "./planner-config.js";

export type RequestPlanningResult =
  | { readonly ok: true; readonly jobId: string }
  | { readonly ok: false; readonly reason: string };

export type HandlePlannerResultOutcome =
  | {
      readonly ok: true;
      readonly artifactId: string;
      readonly digest: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "invalid-output"
        | "job-not-found"
        | "job-not-succeeded"
        | "step-not-succeeded"
        | "invalid-receipt"
        | "artifact-creation-failed";
      readonly errors?: readonly string[];
    };

export interface PlannerService {
  requestPlanning(input: RequestPlanningInput): Promise<RequestPlanningResult>;
  handlePlannerResult(
    jobId: string,
    now?: () => Date,
  ): Promise<HandlePlannerResultOutcome>;
}

export interface PlannerServiceDeps {
  readonly jobs: JobEngine;
  readonly artifacts: ArtifactsService;
  readonly authority: AuthorityService;
  readonly projectNameProvider: (projectId: string) => Promise<string | null>;
  readonly intentProvider: (projectId: string) => Promise<{
    version: number;
    digest: string;
    payload: unknown;
  } | null>;
}

export function createPlannerService(deps: PlannerServiceDeps): PlannerService {
  return {
    async requestPlanning(input) {
      // 1. Get project name and intent for context compilation
      const projectName = await deps.projectNameProvider(input.projectId);
      if (!projectName) {
        return { ok: false, reason: "project-not-found" };
      }
      const intent = await deps.intentProvider(input.projectId);
      if (!intent) {
        return { ok: false, reason: "intent-not-found" };
      }

      // 2. Compile context pack (reuses PKG-109 digest mechanism — single source)
      const { digest }: PlannerContextResult = compilePlannerContextPack({
        projectId: input.projectId,
        projectName,
        intent,
      });

      // 3. Create the agent-turn run spec for the planner role
      const runSpec: RunSpec = {
        project: input.projectId,
        conversation: `planning-${input.projectId}`,
        role: PLANNER_ROLE_NAME,
        contextDigest: digest,
        providerProfile: "opencode-v1",
        // AC4: planner receives NO human-required capability — only delegable ops
        allowedCapabilities: [],
      };

      // 4. Create the planning job with an agent-turn step
      const createJobResult = await deps.jobs.createJob({
        kind: "planning-turn",
        input: {
          projectId: input.projectId,
          intentVersion: input.intentVersion,
          intentDigest: input.intentDigest,
        },
        steps: [{ kind: AGENT_TURN_KIND, input: runSpec }],
      });
      if (!createJobResult.ok) {
        return {
          ok: false,
          reason: `create-job:${createJobResult.reason}`,
        };
      }

      return { ok: true, jobId: createJobResult.job.id };
    },

    async handlePlannerResult(jobId) {
      const nowFn = () => new Date();

      // 1. Get the completed job
      const jobWithSteps = await deps.jobs.getJobWithSteps(jobId);
      if (!jobWithSteps) {
        return { ok: false, reason: "job-not-found" };
      }

      if (jobWithSteps.job.status !== "succeeded") {
        return {
          ok: false,
          reason: "job-not-succeeded",
        };
      }

      const step = jobWithSteps.steps[0];
      if (!step || jobWithSteps.steps.length !== 1) {
        return { ok: false, reason: "invalid-receipt" };
      }

      if (step.status !== "succeeded" || step.effectState !== "completed") {
        return { ok: false, reason: "step-not-succeeded" };
      }

      const receipt = step.effectReceipt as {
        structuredOutput?: unknown;
        contextDigest?: string;
      } | null;

      if (!receipt || !receipt.structuredOutput) {
        return { ok: false, reason: "invalid-receipt" };
      }

      // 2. Validate the structured output
      // AC1: invalid output does NOT create a planned artifact
      const validation = validatePlannerOutput(receipt.structuredOutput);
      if (!validation.valid) {
        return {
          ok: false,
          reason: "invalid-output",
          errors: validation.errors,
        };
      }

      // AC6: agent prose does NOT substitute structured output
      // (already validated by validatePlannerOutput — schema parse rejects prose)

      const data: PlannerOutput = validation.data;

      // 3. Get job input for projectId/intent info
      const jobInput = jobWithSteps.job.input as {
        projectId?: string;
        intentVersion?: number;
        intentDigest?: string;
      };

      const projectId =
        jobInput.projectId ?? data.plan.milestones[0]?.id ?? "unknown";
      const intentVersion = jobInput.intentVersion ?? 1;
      const intentDigest = jobInput.intentDigest ?? "0".repeat(64);

      // 4. Create the planned artifact via ArtifactsService
      // AC2: artifact references EXACT intent version/digest
      const value = {
        projectId,
        intentVersion,
        intentDigest,
        stage: "planned",
        plan: data.plan,
        refutationFindings: null,
        humanDecision: null,
        sprintProposal: {
          sprints: data.sprints.map((s: { id: string; tasks: string[] }) => ({
            id: s.id,
            tasks: s.tasks,
          })),
        },
        taskProposals: data.tasks.map(
          (t: {
            taskId: string;
            description: string;
            dependsOn: string[];
          }) => ({
            taskId: t.taskId,
            description: t.description,
            dependsOn: t.dependsOn,
          }),
        ),
        producerPrincipal: "agent",
        producerAttemptId: step.id,
        createdAt: nowFn().toISOString(),
      };

      // 4. Idempotency check (AC3): if a planned artifact for the same producer
      //    (same job step) already exists, return it instead of duplicating.
      const existing = await deps.artifacts.listByProject(projectId);
      const duplicate = existing.find(
        (a) =>
          a.kind === "planning-cycle-v1" &&
          a.producerAttemptId === step.id &&
          a.intentDigest === intentDigest,
      );
      if (duplicate) {
        return { ok: true, artifactId: duplicate.id, digest: duplicate.digest };
      }

      const artifactInput: CreateArtifactInput = {
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value,
        producerPrincipal: "agent",
        producerAttemptId: step.id,
        parentArtifactIds: [],
        projectId,
        intentVersion,
        intentDigest,
      };

      try {
        const artifact = await deps.artifacts.createArtifact(artifactInput);
        return {
          ok: true,
          artifactId: artifact.id,
          digest: artifact.digest,
        };
      } catch (error) {
        return {
          ok: false,
          reason: "artifact-creation-failed",
          errors: [String(error)],
        };
      }
    },
  };
}
