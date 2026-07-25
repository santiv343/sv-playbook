import { createHash } from "node:crypto";

import { SYSTEM_NOOP_KIND } from "@sv-playbook/contracts/jobs";
import { canonicalize } from "json-canonicalize";
import { z } from "zod";

import type { EffectDefinition } from "./effect-registry.js";

// system.noop-v1 (PKG-101): the deterministic demo effect that proves the
// job lifecycle and restart recovery end to end without any external side
// effect. The receipt is a sha256 over the RFC 8785 canonical input
// (json-canonicalize, the same library the projects domain uses), so the
// same input always reproduces the same receipt.

export const NOOP_EFFECT_RETRY = { maxAttempts: 1, backoffMs: 0 } as const;
export const NOOP_EFFECT_TIMEOUT_MS = 5_000;

const noopInputSchema = z.object({ note: z.string().optional() }).strict();
export type NoopInput = z.infer<typeof noopInputSchema>;

const noopReceiptSchema = z
  .object({
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    input: noopInputSchema,
  })
  .strict();
export type NoopReceipt = z.infer<typeof noopReceiptSchema>;

function digestInput(input: NoopInput): string {
  const canonical = canonicalize(input);
  if (canonical === undefined) {
    throw new Error("noop input is not JSON-serializable");
  }
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function createNoopEffect(): EffectDefinition<NoopInput, NoopReceipt> {
  return {
    kind: SYSTEM_NOOP_KIND,
    inputSchema: noopInputSchema,
    receiptSchema: noopReceiptSchema,
    retry: NOOP_EFFECT_RETRY,
    timeoutMs: NOOP_EFFECT_TIMEOUT_MS,
    effectKey: (_input, location) =>
      `${SYSTEM_NOOP_KIND}:${location.jobId}:${location.stepSeq}`,
    prepare: (input) => noopInputSchema.parse(input),
    invoke: async (input) => ({ digest: digestInput(input), input }),
    // No external side effect exists, so the honest probe answer is always
    // not-started: a completed noop is only ever represented by its stored
    // receipt (the effect key makes a second invocation impossible).
    probe: async () => ({ state: "not-started" }),
    reconcile: (_effectKey, receipt) => noopReceiptSchema.parse(receipt),
  };
}
