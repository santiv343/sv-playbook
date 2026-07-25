import { describe, expect, it } from "vitest";

import * as entrypoint from "./index.js";

describe("backend scaffold", () => {
  it("loads the composition root entrypoint", () => {
    expect(entrypoint).toBeDefined();
  });
});
