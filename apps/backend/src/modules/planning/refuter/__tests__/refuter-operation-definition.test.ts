import { describe, expect, it } from "vitest";

import {
  createRefuterOperationDefinition,
  REFUTER_OPERATION_IDS,
} from "../application/refuter-operation-definition.js";

describe("PKG-202: refuter operation definition", () => {
  it("defines a delegable 'planning.refuter.request-refutation' operation", () => {
    const def = createRefuterOperationDefinition();
    expect(def.id).toBe(REFUTER_OPERATION_IDS.requestRefutation);
    expect(def.authorityClass).toBe("delegable");
    expect(def.executionMode).toBe("sync");
    expect(def.scopes).toContain("planning:refuter");
  });

  it("produces a stable operation descriptor", () => {
    const def = createRefuterOperationDefinition();
    // Project to descriptor shape (mimics registry projection)
    const descriptor = {
      id: def.id,
      summary: def.summary,
      authorityClass: def.authorityClass,
      scopes: def.scopes,
      executionMode: def.executionMode,
      idempotency: def.idempotency,
      eventType: def.eventType,
      receiptType: def.receiptType,
      problems: def.problems,
    };
    expect(descriptor).toMatchObject({
      id: "planning.refuter.request-refutation",
      authorityClass: "delegable",
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
    });
  });
});
