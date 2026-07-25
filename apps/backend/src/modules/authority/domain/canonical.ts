import { createHash } from "node:crypto";

import { canonicalize } from "json-canonicalize";

// Authority domain (PKG-100): the reproducible proposal digest — sha256 over
// the RFC 8785 canonical JSON form of the operation input (json-canonicalize,
// the same mechanism the projects domain uses for intent payloads). Key
// order and whitespace never change it; any semantic change does. The human
// confirms exactly this digest: no wildcards, no future payloads.

export function canonicalizePayload(payload: unknown): string {
  const canonical = canonicalize(payload);
  if (canonical === undefined) {
    throw new Error("operation payload is not JSON-serializable");
  }
  return canonical;
}

export function digestCanonicalPayload(payload: unknown): string {
  return createHash("sha256")
    .update(canonicalizePayload(payload), "utf8")
    .digest("hex");
}
