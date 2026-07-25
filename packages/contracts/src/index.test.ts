import { describe, expect, it } from "vitest";

import * as entrypoint from "./index.js";

describe("contracts scaffold", () => {
  it("loads the contracts entrypoint", () => {
    expect(entrypoint).toBeDefined();
  });
});
