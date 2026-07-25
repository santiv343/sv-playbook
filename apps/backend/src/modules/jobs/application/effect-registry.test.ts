import { SYSTEM_NOOP_KIND } from "@sv-playbook/contracts/jobs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createEffectRegistry,
  DuplicateEffectKindError,
  type EffectDefinition,
} from "./effect-registry.js";
import {
  createNoopEffect,
  NOOP_EFFECT_RETRY,
  NOOP_EFFECT_TIMEOUT_MS,
} from "./noop-effect.js";

function fakeEffect(kind: string): EffectDefinition<{ value: string }> {
  return {
    kind,
    inputSchema: z.object({ value: z.string() }),
    receiptSchema: z.object({ echoed: z.string() }),
    retry: { maxAttempts: 2, backoffMs: 10 },
    timeoutMs: 1000,
    effectKey: (input, location) =>
      `${kind}:${location.jobId}:${location.stepSeq}`,
    prepare: (input) => z.object({ value: z.string() }).parse(input),
    invoke: async (input) => ({ echoed: input.value }),
    probe: async () => ({ state: "not-started" }),
    reconcile: (_effectKey, receipt) =>
      z.object({ echoed: z.string() }).parse(receipt),
  };
}

describe("EffectRegistry", () => {
  it("registers and resolves definitions by kind", () => {
    const registry = createEffectRegistry();
    const effect = fakeEffect("test.echo-v1");
    registry.register(effect);
    expect(registry.get("test.echo-v1")).toBe(effect);
    expect(registry.has("test.echo-v1")).toBe(true);
    expect(registry.kinds()).toEqual(["test.echo-v1"]);
  });

  it("unknown kinds resolve to undefined, never to a fallback", () => {
    const registry = createEffectRegistry();
    expect(registry.get("test.missing-v1")).toBeUndefined();
    expect(registry.has("test.missing-v1")).toBe(false);
  });

  it("a duplicate kind is rejected, never silently replaced", () => {
    const registry = createEffectRegistry();
    registry.register(fakeEffect("test.echo-v1"));
    expect(() => registry.register(fakeEffect("test.echo-v1"))).toThrow(
      DuplicateEffectKindError,
    );
  });

  it("a definition without probe/reconcile cannot be registered (stop condition guard)", () => {
    const registry = createEffectRegistry();
    const incomplete = {
      ...fakeEffect("test.incomplete-v1"),
      probe: undefined,
      reconcile: undefined,
    } as unknown as EffectDefinition;
    expect(() => registry.register(incomplete)).toThrow();
  });
});

describe("system.noop-v1 demo effect", () => {
  const effect = createNoopEffect();
  const location = { jobId: "job-1", stepSeq: 0 };

  it("is registered under the contract kind", () => {
    expect(effect.kind).toBe(SYSTEM_NOOP_KIND);
  });

  it("declares retry and timeout budgets", () => {
    expect(effect.retry).toEqual(NOOP_EFFECT_RETRY);
    expect(effect.timeoutMs).toBe(NOOP_EFFECT_TIMEOUT_MS);
  });

  it("computes a deterministic effect key per job/step location", () => {
    const a = effect.effectKey({ note: "x" }, location);
    const b = effect.effectKey({ note: "x" }, location);
    expect(a).toBe(b);
    expect(a).toBe("system.noop-v1:job-1:0");
    expect(
      effect.effectKey({ note: "x" }, { jobId: "job-2", stepSeq: 0 }),
    ).not.toBe(a);
  });

  it("produces a deterministic receipt for the same input", async () => {
    const first = await effect.invoke(effect.prepare({ note: "demo" }), {
      jobId: "job-1",
      stepId: "step-1",
      attempt: 1,
    });
    const second = await effect.invoke(effect.prepare({ note: "demo" }), {
      jobId: "job-1",
      stepId: "step-1",
      attempt: 2,
    });
    expect(first).toEqual(second);
    expect(effect.receiptSchema.parse(first)).toEqual(first);
  });

  it("has no external side effect, so probe honestly reports not-started", async () => {
    const probe = await effect.probe(
      effect.effectKey({}, location),
      effect.prepare({}),
    );
    expect(probe.state).toBe("not-started");
  });

  it("reconcile validates a receipt against the receipt schema", () => {
    const receipt = effect.receiptSchema.parse({
      digest: "a".repeat(64),
      input: {},
    });
    expect(effect.reconcile("key", receipt)).toEqual(receipt);
    expect(() => effect.reconcile("key", { digest: "nope" })).toThrow();
  });
});
