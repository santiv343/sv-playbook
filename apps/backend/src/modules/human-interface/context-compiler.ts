import { digestCanonicalPayload } from "../authority/domain/canonical.js";

// Context pack for agent turns (contract §9). Compiled deterministically per
// turn from the authoritative sources; the digest is SHA256 of the canonical
// JSON representation. PKG-103 used "pending-digest" — this replaces it with
// a real, verifiable context digest (PRINCIPLE-011, single source).

export interface ContextSource {
  readonly kind: "project" | "intent" | "role" | "authority";
  readonly ref: string;
}

export interface ContextPack {
  readonly project: { readonly id: string; readonly name: string };
  readonly intent: {
    readonly version: number;
    readonly digest: string;
    readonly payload: unknown;
  } | null;
  readonly role: string;
  readonly authority: {
    readonly delegableOperations: readonly string[];
  };
  readonly conversation: {
    readonly id: string;
    readonly recentMessages: ReadonlyArray<{
      readonly kind: string;
      readonly content: string;
    }>;
  };
}

// Compiles the context pack for a human-interface turn. The digest is the
// SHA256 of the canonical JSON of the whole pack — any change in project,
// intent, conversation, or role produces a different digest, which the
// agent-turn effect receipt captures for audit.
export function compileContextPack(input: {
  projectId: string;
  projectName: string;
  intent: { version: number; digest: string; payload: unknown } | null;
  role: string;
  delegableOperations: readonly string[];
  conversationId: string;
  recentMessages: ReadonlyArray<{ kind: string; content: string }>;
}): { pack: ContextPack; digest: string; sources: ContextSource[] } {
  const pack: ContextPack = {
    project: { id: input.projectId, name: input.projectName },
    intent: input.intent,
    role: input.role,
    authority: {
      delegableOperations: [...input.delegableOperations],
    },
    conversation: {
      id: input.conversationId,
      recentMessages: input.recentMessages.map((m) => ({
        kind: m.kind,
        content: m.content,
      })),
    },
  };
  const digest = digestCanonicalPayload(pack);
  const sources: ContextSource[] = [{ kind: "project", ref: input.projectId }];
  if (input.intent) {
    sources.push({
      kind: "intent",
      ref: `${input.intent.version}:${input.intent.digest}`,
    });
  }
  sources.push({ kind: "role", ref: input.role });
  sources.push({ kind: "authority", ref: input.role });
  return { pack, digest, sources };
}
