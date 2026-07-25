import { createHash, randomBytes } from "node:crypto";

// Token hashing (PKG-020). Both bootstrap and session tokens are stored only
// as SHA-256 digests: they are high-entropy secrets, so an unkeyed digest is
// sufficient and keeps verification to a pure lookup by hash. A database
// dump alone never yields a usable token.

// Bootstrap tokens may be transcribed by a human; below this length the
// entropy is not defensible and provisioning is rejected.
export const BOOTSTRAP_TOKEN_MIN_LENGTH = 32;

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

// 256 bits of CSPRNG entropy, URL- and cookie-safe.
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}
