import { createHash } from "node:crypto";

import { canonicalize } from "json-canonicalize";

import { REFUTER_ROLE_CONFIG } from "../role/refuter-role.js";

export interface RefuterContextInput {
  readonly intent: {
    readonly version: number;
    readonly digest: string;
    readonly payload: unknown;
  };
  readonly plannedArtifact: {
    readonly id: string;
    readonly digest: string;
    readonly value: unknown;
  };
  readonly evidence: readonly unknown[];
}

export interface RefuterContextPack {
  readonly role: string;
  readonly contextDigest: string;
  readonly prompt: string;
  readonly content: {
    readonly intent: unknown;
    readonly plannedArtifact: unknown;
    readonly evidence: readonly unknown[];
  };
}

export function compileRefuterContext(
  input: RefuterContextInput,
): RefuterContextPack {
  const pack = {
    role: REFUTER_ROLE_CONFIG.role,
    prompt: REFUTER_ROLE_CONFIG.prompt,
    content: {
      intent: {
        version: input.intent.version,
        digest: input.intent.digest,
        payload: input.intent.payload,
      },
      plannedArtifact: {
        id: input.plannedArtifact.id,
        digest: input.plannedArtifact.digest,
        value: input.plannedArtifact.value,
      },
      evidence: input.evidence,
    },
  };

  const canonical = canonicalize(pack);
  if (canonical === undefined) {
    throw new Error("refuter context pack is not JSON-serializable");
  }

  const contextDigest = createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");

  return { ...pack, contextDigest };
}
