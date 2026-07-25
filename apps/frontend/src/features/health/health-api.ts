import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
  problemDetailsSchema,
  type HealthLiveResponse,
} from "@sv-playbook/contracts/health";

import type { ReadyResult } from "./health-view-model.js";

// Same-origin API access: in local production the backend serves the
// frontend build, in dev the Vite proxy forwards /api to the backend. No
// CORS involved (PKG-010 stop condition guard).
export async function fetchLive(): Promise<HealthLiveResponse> {
  const response = await fetch("/api/health/live", {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`live probe failed: ${response.status}`);
  }
  return healthLiveResponseSchema.parse(await response.json());
}

// A 503 from /ready is a typed problem body, not a network failure: it is
// returned as data so the view can show the degraded state with its checks.
export async function fetchReady(): Promise<ReadyResult> {
  const response = await fetch("/api/health/ready", {
    headers: { accept: "application/json, application/problem+json" },
  });
  if (response.ok) {
    return {
      ok: true,
      data: healthReadyResponseSchema.parse(await response.json()),
    };
  }
  const problem = problemDetailsSchema.parse(await response.json());
  return { ok: false, problem };
}
