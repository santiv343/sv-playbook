import { createHash } from "node:crypto";

import { canonicalize } from "json-canonicalize";

// Implementer context pack (PKG-300, contract §15): single digest
// mechanism, same shape as planner (compilePlannerContextPack) and refuter
// (compileRefuterContext) packs (PRINCIPLE-011 — no second mechanism). The
// implementer receives ONLY the exact task, its write scope, requirements
// and allowed MCP operations — never the full sprint/board or any other
// task's data (AC3).

export interface ImplementerContextInput {
  readonly task: {
    readonly id: string;
    readonly title: string;
    readonly objective: string;
    readonly requirements: readonly string[];
    readonly acceptance: string;
    readonly writeScope: readonly string[];
  };
  readonly intent: { readonly version: number; readonly digest: string };
  readonly plan: {
    readonly sprintId: string;
    readonly decidedArtifactId: string;
  };
  readonly allowedOperations: readonly string[];
}

export interface ImplementerContextPack {
  readonly role: "implementer";
  readonly contextDigest: string;
  readonly content: {
    readonly task: ImplementerContextInput["task"];
    readonly intent: ImplementerContextInput["intent"];
    readonly plan: ImplementerContextInput["plan"];
    readonly allowedOperations: readonly string[];
  };
}

export function compileImplementerContextPack(
  input: ImplementerContextInput,
): ImplementerContextPack {
  const pack = {
    role: "implementer" as const,
    content: {
      task: {
        id: input.task.id,
        title: input.task.title,
        objective: input.task.objective,
        requirements: input.task.requirements,
        acceptance: input.task.acceptance,
        writeScope: input.task.writeScope,
      },
      intent: { version: input.intent.version, digest: input.intent.digest },
      plan: {
        sprintId: input.plan.sprintId,
        decidedArtifactId: input.plan.decidedArtifactId,
      },
      allowedOperations: input.allowedOperations,
    },
  };

  const canonical = canonicalize(pack);
  if (canonical === undefined) {
    throw new Error("implementer context pack is not JSON-serializable");
  }
  const contextDigest = createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");

  return { ...pack, contextDigest };
}
