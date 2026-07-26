import { useQuery } from "@tanstack/react-query";

import { fetchDeliveryTimeline } from "./delivery-api.js";
import { deriveDeliveryViewModel } from "./delivery-view-model.js";
import { DeliveryTimelineView } from "./DeliveryTimelineView.js";

// PKG-304: Delivery timeline page
// Fetches the delivery timeline for a task and renders the full pipeline
// with proper state distinctions (AC2-AC6).

export const DELIVERY_TIMELINE_QUERY_KEY = ["delivery", "timeline"] as const;
const DELIVERY_REFETCH_INTERVAL_MS = 2_000;

export function DeliveryTimelinePage({ taskId }: { taskId: string }) {
  const timeline = useQuery({
    queryKey: [...DELIVERY_TIMELINE_QUERY_KEY, taskId],
    queryFn: () => fetchDeliveryTimeline(taskId),
    refetchInterval: DELIVERY_REFETCH_INTERVAL_MS,
  });

  const view = deriveDeliveryViewModel(
    {
      status: timeline.status as "pending" | "error" | "success",
      data: timeline.data,
    },
    new Date(),
  );

  return <DeliveryTimelineView view={view} />;
}
