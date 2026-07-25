import { describe, expect, it } from "vitest";

import { digestCanonicalPayload } from "../../authority/domain/canonical.js";

// Cross-equivalence test (PRINCIPLE-011/016): the contracts digest function
// and the backend digest function must produce IDENTICAL output for any
// payload. Both use `json-canonicalize` (RFC 8785) + sha256 — the same
// algorithm, not two algorithms that happen to look similar.

const CONTRACTS_DIGEST_ERR =
  "cross-equivalence: contracts not importable — this test must run where both packages are available";

async function contractsDigest(payload: unknown): Promise<string> {
  const mod = await import("@sv-playbook/contracts/artifacts");
  return mod.digestArtifactValue(payload);
}

async function contractsCanonical(payload: unknown): Promise<string> {
  const mod = await import("@sv-playbook/contracts/artifacts");
  return mod.canonicalizeArtifactValue(payload);
}

describe("PKG-200-FIX2: cross-equivalence — contracts and backend digests match", () => {
  it("empty object", async () => {
    const payload = {};
    const a = digestCanonicalPayload(payload);
    const b = await contractsDigest(payload);
    expect(a).toBe(b);
  });

  it("flat key-value", async () => {
    const payload = { a: 1, b: "hello", c: true };
    const a = digestCanonicalPayload(payload);
    const b = await contractsDigest(payload);
    expect(a).toBe(b);
  });

  it("nested object", async () => {
    const payload = { outer: { inner: [1, 2, 3], key: "val" }, top: 42 };
    const a = digestCanonicalPayload(payload);
    const b = await contractsDigest(payload);
    expect(a).toBe(b);
  });

  it("array at root", async () => {
    const payload = [3, 1, 2];
    const a = digestCanonicalPayload(payload);
    const b = await contractsDigest(payload);
    expect(a).toBe(b);
  });

  it("key order independence (both algorithms sort keys)", async () => {
    const payloadA = { z: 26, y: 25, x: 24 };
    const payloadB = { x: 24, y: 25, z: 26 };
    const a = digestCanonicalPayload(payloadA);
    const b = digestCanonicalPayload(payloadB);
    const c = await contractsDigest(payloadA);
    const d = await contractsDigest(payloadB);
    expect(a).toBe(b); // backend: same payload different key order
    expect(c).toBe(d); // contracts: same
    expect(a).toBe(c); // cross-equivalence
    expect(b).toBe(d); // cross-equivalence
  });

  it("planning-cycle-v1-like payload", async () => {
    const payload = {
      stage: "planned",
      projectId: "a1b2c3d4-e5f6-4789-abcd-ef0123456789",
      intentVersion: 1,
      intentDigest: "abcd".repeat(16), // 64 hex chars
      plan: { milestones: [{ id: "m1", description: "M1" }] },
      refutationFindings: null,
      humanDecision: null,
    };
    const a = digestCanonicalPayload(payload);
    const b = await contractsDigest(payload);
    expect(a).toBe(b);
  });

  it("canonicalizeArtifactValue output matches canonicalizePayload", async () => {
    const payload = { b: 2, a: [3, 1, 2], c: { nested: true } };
    const backendCanon = digestCanonicalPayload(payload);
    const contractCanon = await contractsDigest(payload);
    expect(backendCanon).toBe(contractCanon);
  });
});
