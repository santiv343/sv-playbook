import { useQuery } from "@tanstack/react-query";

import { fetchLive, fetchReady } from "./health-api.js";
import { deriveHealthView } from "./health-view-model.js";
import { HealthStatusView } from "./HealthStatusView.js";

const REFETCH_INTERVAL_MS = 5000;

export function HealthPage() {
  const live = useQuery({
    queryKey: ["health", "live"],
    queryFn: fetchLive,
    refetchInterval: REFETCH_INTERVAL_MS,
    retry: false,
  });
  const ready = useQuery({
    queryKey: ["health", "ready"],
    queryFn: fetchReady,
    refetchInterval: REFETCH_INTERVAL_MS,
    retry: false,
  });

  const view = deriveHealthView(
    { status: live.status },
    { status: ready.status, data: ready.data },
  );
  return <HealthStatusView view={view} />;
}
