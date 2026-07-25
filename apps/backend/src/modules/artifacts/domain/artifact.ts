// Artifacts domain (PKG-200).
// Digest algorithm: reuses digestCanonicalPayload from authority/domain
// (PRINCIPLE-011 single source — both converge on RFC 8785 + sha256).
// Imported directly; no code duplication (PRINCIPLE-011).

export {
  canonicalizePayload as canonicalizeArtifactPayload,
  digestCanonicalPayload as digestArtifactPayload,
} from "../../authority/domain/canonical.js";
