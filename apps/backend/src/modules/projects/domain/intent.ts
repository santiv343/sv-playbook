import { createHash } from "node:crypto";

import type { IntentPayload } from "@sv-playbook/contracts/projects";
import { canonicalize } from "json-canonicalize";

// Projects domain (PKG-021): the reproducible intent digest. No Fastify,
// Kysely, pg, MCP, Git or OpenCode imports here (contract §3).
//
// The digest is sha256 over the RFC 8785 canonical JSON form of the
// canonical payload (json-canonicalize, already a backend dependency). Key
// order and insignificant whitespace never change it; any semantic change
// does. It is stored on every intent_versions row and is the identity of
// the payload for CAS, events and (later) HumanProposal confirmation.

export function canonicalizeIntentPayload(payload: IntentPayload): string {
  const canonical = canonicalize(payload);
  if (canonical === undefined) {
    throw new Error("intent payload is not JSON-serializable");
  }
  return canonical;
}

export function digestIntentPayload(payload: IntentPayload): string {
  return createHash("sha256")
    .update(canonicalizeIntentPayload(payload), "utf8")
    .digest("hex");
}
