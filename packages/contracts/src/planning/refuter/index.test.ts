import { describe, expect, it } from "vitest";
import { z } from "zod";

import { FINDING_SEVERITY_LEVELS, refutationResultSchema, refuterFindingSchema, requestRefutationInputSchema } from "./index.js";

describe("PKG-202 refuter contracts", () => {
  describe("refuterFindingSchema", () => {
    it("PKG-202-AC3: accepts a valid finding with all fields", () => {
      const finding = {
        findingId: "finding-1",
        severity: "high",
        claim: "The milestone ordering violates dependency constraints",
        evidence: "Milestone M2 depends on M1 but is scheduled before it",
        consequence: "Implementers will attempt M2 before M1 is ready",
        suggestedResolution: "Reorder milestones to M1 → M2",
      };
      const result = refuterFindingSchema.safeParse(finding);
      expect(result.success).toBe(true);
    });

    it("PKG-202-AC3: rejects a finding missing severity", () => {
      const finding = {
        findingId: "f1",
        claim: "Bad ordering",
        evidence: "Evidence here",
        consequence: "Consequence here",
        suggestedResolution: "Reorder",
      };
      const result = refuterFindingSchema.safeParse(finding);
      expect(result.success).toBe(false);
    });

    it("PKG-202-AC3: rejects invalid severity level", () => {
      const finding = {
        findingId: "f1",
        severity: "extreme",
        claim: "Bad ordering",
        evidence: "Evidence here",
        consequence: "Consequence here",
        suggestedResolution: "Reorder",
      };
      const result = refuterFindingSchema.safeParse(finding);
      expect(result.success).toBe(false);
    });

    it("PKG-202-AC3: rejects empty claim", () => {
      const finding = {
        findingId: "f1",
        severity: "high",
        claim: "",
        evidence: "Evidence here",
        consequence: "Consequence here",
        suggestedResolution: "Reorder",
      };
      const result = refuterFindingSchema.safeParse(finding);
      expect(result.success).toBe(false);
    });
  });

  describe("FINDING_SEVERITY_LEVELS", () => {
    it("includes all expected levels", () => {
      expect(FINDING_SEVERITY_LEVELS).toEqual([
        "critical",
        "high",
        "medium",
        "low",
        "info",
      ]);
    });
  });

  describe("refutationResultSchema", () => {
    it("PKG-202-AC3: accepts findings array with isNoMaterialFindings=false", () => {
      const result = {
        isNoMaterialFindings: false,
        findings: [
          {
            findingId: "f1",
            severity: "high",
            claim: "Claim",
            evidence: "Evidence",
            consequence: "Consequence",
            suggestedResolution: "Resolution",
          },
        ],
      };
      const parsed = refutationResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.isNoMaterialFindings).toBe(false);
        expect(parsed.data.findings).toHaveLength(1);
      }
    });

    it("PKG-202-AC3: accepts no-material-findings with justification", () => {
      const result = {
        isNoMaterialFindings: true,
        justification: "All dependencies are correctly ordered after careful review",
      };
      const parsed = refutationResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.isNoMaterialFindings).toBe(true);
      }
    });

    it("PKG-202-AC3: rejects findings array with isNoMaterialFindings=false but empty array", () => {
      const result = {
        isNoMaterialFindings: false,
        findings: [],
      };
      const parsed = refutationResultSchema.safeParse(result);
      expect(parsed.success).toBe(false);
    });

    it("PKG-202-AC3: rejects no-material-findings without justification", () => {
      const result = {
        isNoMaterialFindings: true,
      };
      const parsed = refutationResultSchema.safeParse(result);
      expect(parsed.success).toBe(false);
    });

    it("PKG-202-AC3: rejects no-material-findings with empty justification", () => {
      const result = {
        isNoMaterialFindings: true,
        justification: "",
      };
      const parsed = refutationResultSchema.safeParse(result);
      expect(parsed.success).toBe(false);
    });
  });

  describe("requestRefutationInputSchema", () => {
    const validInput = {
      plannedArtifactId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      refuterAttemptId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      refutationResult: {
        isNoMaterialFindings: false,
        findings: [
          {
            findingId: "f1",
            severity: "high",
            claim: "Claim",
            evidence: "Evidence",
            consequence: "Consequence",
            suggestedResolution: "Resolution",
          },
        ],
      },
    };

    it("accepts a valid request refutation input", () => {
      const result = requestRefutationInputSchema.safeParse(validInput);
      expect(result.success).toBe(true);
    });

    it("rejects non-UUID plannedArtifactId", () => {
      const result = requestRefutationInputSchema.safeParse({
        ...validInput,
        plannedArtifactId: "not-a-uuid",
      });
      expect(result.success).toBe(false);
    });

    it("rejects non-UUID refuterAttemptId", () => {
      const result = requestRefutationInputSchema.safeParse({
        ...validInput,
        refuterAttemptId: "not-a-uuid",
      });
      expect(result.success).toBe(false);
    });

    it("rejects extra unknown keys (strict)", () => {
      const result = requestRefutationInputSchema.safeParse({
        ...validInput,
        extraField: "should-not-be-here",
      });
      expect(result.success).toBe(false);
    });
  });
});
