import type { DeliveryTimeline } from "@sv-playbook/contracts/delivery";
import {
  getDeliveryTimelineResponseSchema,
  DELIVERY_SIGNAL_SOURCE,
} from "@sv-playbook/contracts/delivery";

// PKG-304: Delivery timeline API client
// Fixture-driven frontend: renders the full task delivery pipeline
// (workspace → job/attempt → candidate → verify → review → integration → completion).
//
// The actual backend endpoints are implemented by PKG-301/302/303.
// This client will be wired into the delivery feature once endpoints exist.

export type DeliveryUnavailable = {
  readonly ok: false;
  readonly reason: "unauthenticated" | "unavailable" | "not-found";
};

export type GetDeliveryTimelineResult =
  | {
      readonly ok: true;
      readonly source: typeof DELIVERY_SIGNAL_SOURCE;
      readonly observedAt: string;
      readonly timeline: DeliveryTimeline | null;
    }
  | DeliveryUnavailable;

async function get(path: string): Promise<Response | null> {
  try {
    return await fetch(path, { credentials: "same-origin" });
  } catch {
    return null;
  }
}

export async function fetchDeliveryTimeline(
  taskId: string,
): Promise<GetDeliveryTimelineResult> {
  const response = await get(`/api/tasks/${taskId}/delivery-timeline`);
  if (!response) {
    return { ok: false, reason: "unavailable" };
  }
  if (response.status === 401) {
    return { ok: false, reason: "unauthenticated" };
  }
  if (response.status === 404) {
    return { ok: false, reason: "not-found" };
  }
  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }
  const parsed = getDeliveryTimelineResponseSchema.safeParse(
    await response.json(),
  );
  if (!parsed.success) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, ...parsed.data };
}
