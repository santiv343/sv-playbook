import { describe, expect, it } from "vitest";

import { createDecisionOperationDefinitions } from "../application/decision-operation-definitions.js";

describe("PKG-203-AC2: decision operations are human-required", () => {
  it("accept/reject/amend-plan-v1 are all authorityClass=human-required", () => {
    const defs = createDecisionOperationDefinitions();
    expect(defs).toHaveLength(3);
    for (const def of defs) {
      expect(def.authorityClass).toBe("human-required");
      // human-required requires CAS idempotency + a receiptType (registry
      // wiring invariant, contract §4/§10) — an agent grant can never
      // execute these directly, only ever create a HumanProposal.
      expect(def.idempotency).toBe("cas");
      expect(def.receiptType).not.toBeNull();
    }
  });

  it("declares the 3 stable operation ids", () => {
    const ids = createDecisionOperationDefinitions().map((d) => d.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "planning.decision.accept-plan-v1",
        "planning.decision.reject-plan-v1",
        "planning.decision.amend-plan-v1",
      ]),
    );
  });
});
