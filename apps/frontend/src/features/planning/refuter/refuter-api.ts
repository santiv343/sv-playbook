export interface FindingItem {
  readonly findingId: string;
  readonly severity: "critical" | "high" | "medium" | "low" | "info";
  readonly claim: string;
  readonly evidence: string;
  readonly consequence: string;
  readonly suggestedResolution: string;
}

export type RefutationResult =
  | {
      readonly isNoMaterialFindings: false;
      readonly findings: readonly FindingItem[];
    }
  | { readonly isNoMaterialFindings: true; readonly justification: string };
