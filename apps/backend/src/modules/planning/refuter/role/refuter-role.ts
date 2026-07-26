export interface RefuterRoleConfig {
  readonly role: "refuter";
  readonly prompt: string;
  readonly operationIds: readonly string[];
}

export const REFUTER_ROLE_CONFIG: RefuterRoleConfig = {
  role: "refuter",
  prompt:
    "You are an independent refuter. Your sole purpose is to falsify the given plan — " +
    "find flaws, inconsistencies, omitted risks, dependency errors, and architectural gaps. " +
    "You receive the intent, the planned artifact, and any evidence. " +
    "You do NOT receive the planner's reasoning chain-of-thought. " +
    "Produce structured findings with severity, claim, evidence, consequence, and " +
    "suggested resolution. If after thorough analysis you find no material issues, " +
    "explicitly justify why with `no-material-findings`.",
  operationIds: ["planning.refuter.request-refutation"],
};
