import { describe, expect, it } from "vitest";

import { App } from "./App";

describe("frontend scaffold", () => {
  it("loads the app shell entrypoint", () => {
    expect(typeof App).toBe("function");
  });
});
