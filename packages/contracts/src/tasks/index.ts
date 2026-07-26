import { z } from "zod";

// ─── Tasks/sprints contracts (PKG-203) ──────────────────────────────────
// Single source for the task/sprint materialization vocabulary and the
// dependency-graph validation used before ANY write (AC4/AC8). Declares the
// FULL contract §7 task lifecycle enum as future-proofing — this package
// only produces `planned`/`ready` transitions; later delivery packages own
// the rest.

export const TASK_STATUSES = [
  "planned",
  "ready",
  "paused",
  "running",
  "review",
  "integrating",
  "integrated",
  "completed",
  "blocked",
  "cancelled",
  "abandoned",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const taskStatusSchema = z.enum(TASK_STATUSES);

// Statuses this package is allowed to assign at materialization time
// (contract §15: "tasks sin dependencies quedan ready; las demas planned").
export const MATERIALIZATION_TASK_STATUSES = ["planned", "ready"] as const;

export const SPRINT_STATUSES = [
  "proposed",
  "active",
  "awaiting-acceptance",
  "accepted",
  "changes-requested",
  "cancelled",
] as const;
export type SprintStatus = (typeof SPRINT_STATUSES)[number];
export const sprintStatusSchema = z.enum(SPRINT_STATUSES);

// The minimal input shape this package needs from a decided artifact's
// `taskProposals` (contract's planning-cycle-v1 `taskProposalSchema`:
// taskId, description, dependsOn). No new fields are invented here —
// PRINCIPLE-011 single source stays with the planning contract.
export const materializationTaskProposalSchema = z.object({
  taskId: z.string().min(1),
  description: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
});
export type MaterializationTaskProposal = z.infer<
  typeof materializationTaskProposalSchema
>;

export interface DependencyGraphOk {
  readonly ok: true;
  // Topological order of proposal taskIds (dependencies before dependents).
  readonly order: readonly string[];
}
export interface DependencyGraphInvalid {
  readonly ok: false;
  readonly errors: readonly string[];
}
export type DependencyGraphResult = DependencyGraphOk | DependencyGraphInvalid;

// AC4/AC8: validates the WHOLE batch before any write.
// - every taskId must be unique (duplicate identity == duplicate position,
//   since position is derived from array order per taskId — no separate
//   position field exists on the planning contract to duplicate);
// - every dependsOn edge must reference a taskId present in the SAME batch;
// - the graph must be acyclic (topological check, Kahn's algorithm).
export function validateDependencyGraph(
  proposals: readonly MaterializationTaskProposal[],
): DependencyGraphResult {
  const errors: string[] = [];

  if (proposals.length === 0) {
    return { ok: false, errors: ["materialization batch is empty"] };
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const p of proposals) {
    if (seen.has(p.taskId)) duplicates.add(p.taskId);
    seen.add(p.taskId);
  }
  for (const dup of duplicates) {
    errors.push(`duplicate taskId (duplicate position): ${dup}`);
  }

  const knownIds = new Set(proposals.map((p) => p.taskId));
  for (const p of proposals) {
    for (const dep of p.dependsOn) {
      if (!knownIds.has(dep)) {
        errors.push(
          `task ${p.taskId} depends on unknown taskId ${dep} (not in this batch)`,
        );
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Kahn's algorithm: cycles leave nodes with indegree > 0 unresolved.
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const p of proposals) {
    indegree.set(p.taskId, 0);
    adjacency.set(p.taskId, []);
  }
  for (const p of proposals) {
    for (const dep of p.dependsOn) {
      adjacency.get(dep)!.push(p.taskId);
      indegree.set(p.taskId, (indegree.get(p.taskId) ?? 0) + 1);
    }
  }
  const queue: string[] = [];
  for (const [id, deg] of indegree) {
    if (deg === 0) queue.push(id);
  }
  // Deterministic order: process by original array order among zero-indegree.
  const orderIndex = new Map(proposals.map((p, i) => [p.taskId, i]));
  queue.sort((a, b) => orderIndex.get(a)! - orderIndex.get(b)!);

  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    const nexts = [...(adjacency.get(id) ?? [])].sort(
      (a, b) => orderIndex.get(a)! - orderIndex.get(b)!,
    );
    for (const next of nexts) {
      const deg = indegree.get(next)! - 1;
      indegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }

  if (order.length !== proposals.length) {
    const cyclic = proposals
      .map((p) => p.taskId)
      .filter((id) => !order.includes(id));
    return {
      ok: false,
      errors: [`dependency cycle detected among taskIds: ${cyclic.join(", ")}`],
    };
  }

  return { ok: true, order };
}

// ─── Persisted shapes ────────────────────────────────────────────────────

export const taskRecordSchema = z.object({
  id: z.uuid(),
  sprintId: z.uuid(),
  proposalTaskId: z.string().min(1),
  title: z.string().min(1),
  objective: z.string().min(1),
  requirements: z.array(z.string()).default([]),
  acceptance: z.string().default(""),
  writeScope: z.array(z.string()).default([]),
  position: z.number().int().nonnegative(),
  status: taskStatusSchema,
  version: z.number().int().positive(),
  projectId: z.uuid(),
  intentVersion: z.number().int().positive(),
  intentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  decidedArtifactId: z.uuid(),
  createdAt: z.iso.datetime(),
});
export type TaskRecordShape = z.infer<typeof taskRecordSchema>;

export const sprintRecordSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  decidedArtifactId: z.uuid(),
  status: sprintStatusSchema,
  intentVersion: z.number().int().positive(),
  intentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.iso.datetime(),
});
export type SprintRecordShape = z.infer<typeof sprintRecordSchema>;

export const TASK_EVENT_TYPES = {
  sprintMaterialized: "tasks.sprint-materialized",
  taskMaterialized: "tasks.task-materialized",
} as const;

export const TASKS_PROBLEM_TYPES = {
  dependencyGraphInvalid:
    "urn:sv-playbook:problem:tasks-dependency-graph-invalid",
} as const;
