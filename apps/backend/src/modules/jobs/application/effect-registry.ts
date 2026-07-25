import { z } from "zod";

// The Effect Registry (PKG-101, contract §12): every external effect is
// declared once by kind with its input/receipt schemas, effect key, the
// prepare/invoke/probe/reconcile protocol and its retry/timeout budgets.
// An effect without probe/reconcile cannot be registered — blind retry is
// a stop condition, not a configuration.

export interface EffectLocation {
  readonly jobId: string;
  readonly stepSeq: number;
}

export interface EffectInvocation {
  readonly jobId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly effectKey?: string;
}

export interface EffectRetry {
  readonly maxAttempts: number;
  readonly backoffMs: number;
}

// What the external world can prove about an effect key. `ambiguous`
// BLOCKS the step — the engine never retries on it (contract §12).
export type EffectProbeResult<R = unknown> =
  | { readonly state: "not-started" }
  | { readonly state: "completed"; readonly receipt: R }
  | { readonly state: "ambiguous"; readonly detail: string };

export interface EffectDefinition<I = unknown, R = unknown> {
  readonly kind: string;
  readonly inputSchema: z.ZodType<I>;
  readonly receiptSchema: z.ZodType<R>;
  readonly retry: EffectRetry;
  readonly timeoutMs: number;
  // Method signatures (not function-typed properties) so a concrete
  // EffectDefinition<Input, Receipt> stays assignable to the registry's
  // EffectDefinition<unknown, unknown> under strictFunctionTypes.
  // Deterministic identity of the effect occurrence: same job/step location
  // always yields the same key, and the key is globally unique in storage.
  effectKey(input: I, location: EffectLocation): string;
  // Validates and canonicalizes the stored step input before any use.
  prepare(input: unknown): I;
  invoke(input: I, invocation: EffectInvocation): Promise<R>;
  // Asks the external system what actually happened to this effect key.
  probe(effectKey: string, input: I): Promise<EffectProbeResult<R>>;
  // Validates a receipt coming from a probe/recovery path against the
  // receipt schema — recovery never fabricates an unvalidated receipt.
  reconcile(effectKey: string, receipt: unknown): R;
}

export class DuplicateEffectKindError extends Error {
  readonly kind: string;

  constructor(kind: string) {
    super(`duplicate effect kind: ${kind}`);
    this.name = "DuplicateEffectKindError";
    this.kind = kind;
  }
}

export class IncompleteEffectDefinitionError extends Error {
  readonly kind: string;

  constructor(kind: string, missing: string) {
    super(`effect kind ${kind} is missing ${missing}`);
    this.name = "IncompleteEffectDefinitionError";
    this.kind = kind;
  }
}

export interface EffectRegistry {
  register(effect: EffectDefinition): void;
  get(kind: string): EffectDefinition | undefined;
  has(kind: string): boolean;
  kinds(): string[];
}

export function createEffectRegistry(): EffectRegistry {
  const definitions = new Map<string, EffectDefinition>();
  return {
    register(effect) {
      if (typeof effect?.kind !== "string" || effect.kind.length === 0) {
        throw new IncompleteEffectDefinitionError("(unknown)", "kind");
      }
      if (typeof effect.probe !== "function") {
        throw new IncompleteEffectDefinitionError(effect.kind, "probe");
      }
      if (typeof effect.reconcile !== "function") {
        throw new IncompleteEffectDefinitionError(effect.kind, "reconcile");
      }
      if (definitions.has(effect.kind)) {
        throw new DuplicateEffectKindError(effect.kind);
      }
      definitions.set(effect.kind, effect);
    },
    get(kind) {
      return definitions.get(kind);
    },
    has(kind) {
      return definitions.has(kind);
    },
    kinds() {
      return [...definitions.keys()].sort();
    },
  };
}
