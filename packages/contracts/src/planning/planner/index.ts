import { z } from "zod";

// Planner role config (PKG-201). The planner transforms approved intent into
// validated plan/sprint/task proposals. Minimal prompt — the context pack
// carries the real contract.

export const PLANNER_ROLE = "planner" as const;

export const PLANNER_ROLE_CONTRACT =
  `You are the planner agent. Your sole job is to transform an approved project intent into a validated plan with sprint and task proposals.
Rules:
1. Produce ONLY a JSON object matching the planner output schema.
2. Every task proposal MUST have an observable acceptance field (OBSERVABLE_ACCEPTANCE) describing how to deterministically verify completion.
3. Every task proposal MAY declare dependencies (dependsOn) referencing other task IDs.
4. You MUST include at least one sprint and at least one task.
5. You MUST NOT write to the database, execute operations, or interact with the human.
6. Output ONLY valid JSON — no prose, no explanations, no markdown outside the JSON.` as const;

// Planner delegable operations (contract §4: reads and requesting planning are
// delegable). The planner receives NO human-required operation (AC4).

export const PLANNER_DELEGABLE_OPERATIONS: readonly string[] = [
  "projects.list",
  "projects.resume",
  "projects.intent.get",
  "planning.request-planning",
];

// Operation IDs for planning operations

export const PLANNING_OPERATION_IDS = {
  requestPlanning: "planning.request-planning",
} as const;

// Request planning input: the agent calls this with the project and intent.
// The handler creates a planning job (agent-turn-v1) and returns the job id.

export const requestPlanningInputSchema = z
  .object({
    projectId: z.string().uuid(),
    intentVersion: z.number().int().positive(),
    intentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type RequestPlanningInput = z.infer<typeof requestPlanningInputSchema>;

// Request planning response: the operation returns the created job id.
export const requestPlanningResponseSchema = z
  .object({
    jobId: z.string().uuid(),
    statusUrl: z.string(),
  })
  .strict();
export type RequestPlanningResponse = z.infer<
  typeof requestPlanningResponseSchema
>;

// Planner structured output: the agent MUST produce this exact shape (AC6).
// OBSERVABLE_ACCEPTANCE is the key field (AC5) — describes how to
// deterministically verify completion.

export const taskProposalWithAcceptanceSchema = z.object({
  taskId: z.string().min(1),
  description: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
  observableAcceptance: z.string().min(1),
});
export type TaskProposalWithAcceptance = z.infer<
  typeof taskProposalWithAcceptanceSchema
>;

export const sprintProposalWithTasksSchema = z.object({
  id: z.string().min(1),
  tasks: z.array(z.string()).min(1),
});

export const plannerOutputSchema = z
  .object({
    plan: z.object({
      milestones: z.array(
        z.object({
          id: z.string().min(1),
          description: z.string().min(1),
        }),
      ),
    }),
    sprints: z.array(sprintProposalWithTasksSchema).min(1),
    tasks: z.array(taskProposalWithAcceptanceSchema).min(1),
  })
  .strict();
export type PlannerOutput = z.infer<typeof plannerOutputSchema>;

// Validates planner output: checks schema + acceptance fields + dependency
// consistency + scope (no orphan task refs). Returns empty array when valid.

export function validatePlannerOutput(
  output: unknown,
): { valid: true; data: PlannerOutput } | { valid: false; errors: string[] } {
  const parsed = plannerOutputSchema.safeParse(output);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (i) => `${i.path.join(".")}: ${i.message}`,
      ),
    };
  }

  const data = parsed.data;
  const errors: string[] = [];

  // Collect all defined task ids
  const definedTaskIds = new Set(data.tasks.map((t) => t.taskId));

  // Every task in sprint proposals must exist in the tasks array
  for (const sprint of data.sprints) {
    for (const taskId of sprint.tasks) {
      if (!definedTaskIds.has(taskId)) {
        errors.push(
          `sprint "${sprint.id}" references unknown task "${taskId}"`,
        );
      }
    }
  }

  // Every dependency must reference an existing task
  for (const task of data.tasks) {
    for (const dep of task.dependsOn) {
      if (!definedTaskIds.has(dep)) {
        errors.push(`task "${task.taskId}" depends on unknown task "${dep}"`);
      }
    }
  }

  // Every task must appear in at least one sprint
  const tasksInSprints = new Set(data.sprints.flatMap((s) => s.tasks));
  for (const task of data.tasks) {
    if (!tasksInSprints.has(task.taskId)) {
      errors.push(`task "${task.taskId}" is not assigned to any sprint`);
    }
  }

  // Every task must have observable acceptance (non-empty string, checked by schema)

  if (errors.length > 0) return { valid: false, errors };

  return { valid: true, data };
}

// Prose-only output detection: a string that is not valid JSON fails AC6.
export function isProseOnly(output: unknown): boolean {
  if (typeof output === "string") return true;
  // An object without the expected planning structure counts as prose
  if (typeof output === "object" && output !== null && !Array.isArray(output)) {
    // Check if it has the minimal planner output structure
    const hasPlan =
      "plan" in output &&
      typeof (output as Record<string, unknown>).plan === "object";
    const hasTasks =
      "tasks" in output &&
      Array.isArray((output as Record<string, unknown>).tasks);
    const hasSprints =
      "sprints" in output &&
      Array.isArray((output as Record<string, unknown>).sprints);
    return !(hasPlan && hasTasks && hasSprints);
  }
  return true;
}

// Problem types for planning operations

export const PLANNING_PROBLEM_TYPES = {
  invalidPlannerOutput: "urn:sv-playbook:problem:invalid-planner-output",
  intentNotFound: "urn:sv-playbook:problem:planning-intent-not-found",
  projectNotFound: "urn:sv-playbook:problem:planning-project-not-found",
} as const;
