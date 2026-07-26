import { digestCanonicalPayload } from "../../authority/domain/canonical.js";
import { PLANNER_ROLE } from "./planner-config.js";

export interface PlannerContextPack {
  readonly project: { readonly id: string; readonly name: string };
  readonly intent: {
    readonly version: number;
    readonly digest: string;
    readonly payload: unknown;
  } | null;
  readonly role: string;
  readonly planningSchema: {
    readonly description: string;
    readonly schemaVersion: string;
    readonly roleContract: string;
  };
}

export interface PlannerContextSource {
  readonly kind: "project" | "intent" | "role" | "planning-schema";
  readonly ref: string;
}

export interface PlannerContextResult {
  readonly pack: PlannerContextPack;
  readonly digest: string;
  readonly sources: PlannerContextSource[];
}

import { PLANNER_ROLE_CONTRACT } from "@sv-playbook/contracts/planning/planner";

export function compilePlannerContextPack(input: {
  projectId: string;
  projectName: string;
  intent: { version: number; digest: string; payload: unknown } | null;
}): PlannerContextResult {
  const pack: PlannerContextPack = {
    project: { id: input.projectId, name: input.projectName },
    intent: input.intent,
    role: PLANNER_ROLE,
    planningSchema: {
      description: "Planner structured output schema",
      schemaVersion: "1",
      roleContract: PLANNER_ROLE_CONTRACT,
    },
  };
  const digest = digestCanonicalPayload(pack);
  const sources: PlannerContextSource[] = [
    { kind: "project", ref: input.projectId },
    { kind: "planning-schema", ref: "v1" },
    { kind: "role", ref: PLANNER_ROLE },
  ];
  if (input.intent) {
    sources.push({
      kind: "intent",
      ref: `${input.intent.version}:${input.intent.digest}`,
    });
  }
  return { pack, digest, sources };
}
