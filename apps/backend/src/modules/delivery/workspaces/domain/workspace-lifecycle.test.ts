import { describe, expect, it } from "vitest";

import {
  assertLegalWorkspaceTransition,
  IllegalWorkspaceTransitionError,
} from "./workspace-lifecycle.js";

describe("workspace lifecycle", () => {
  it("allows provisioning -> active", () => {
    expect(() =>
      assertLegalWorkspaceTransition("provisioning", "active"),
    ).not.toThrow();
  });

  it("allows active -> cleaning -> cleaned", () => {
    expect(() =>
      assertLegalWorkspaceTransition("active", "cleaning"),
    ).not.toThrow();
    expect(() =>
      assertLegalWorkspaceTransition("cleaning", "cleaned"),
    ).not.toThrow();
  });

  it("rejects a terminal cleaned workspace reactivating", () => {
    expect(() => assertLegalWorkspaceTransition("cleaned", "active")).toThrow(
      IllegalWorkspaceTransitionError,
    );
  });

  it("rejects skipping straight from provisioning to cleaned", () => {
    expect(() =>
      assertLegalWorkspaceTransition("provisioning", "cleaned"),
    ).toThrow(IllegalWorkspaceTransitionError);
  });

  it("allows a failed cleanup to be retried", () => {
    expect(() =>
      assertLegalWorkspaceTransition("cleanup-failed", "cleaning"),
    ).not.toThrow();
  });
});
