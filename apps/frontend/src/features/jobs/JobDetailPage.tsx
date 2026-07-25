import { useQuery } from "@tanstack/react-query";

import { fetchJob, fetchJobEvents } from "./jobs-api.js";
import { deriveJobDetailView } from "./jobs-view-model.js";
import { JobDetailView, type JobEventsPanelState } from "./JobDetailView.js";

// Job detail page (PKG-101): one job with its steps, effect triples and
// audit events, derived from the read API with honest signal states.
export const JOB_DETAIL_QUERY_KEY = ["jobs", "detail"] as const;
const JOB_REFETCH_INTERVAL_MS = 2_000;

export function JobDetailPage({ jobId }: { jobId: string }) {
  const detail = useQuery({
    queryKey: [...JOB_DETAIL_QUERY_KEY, jobId],
    queryFn: () => fetchJob(jobId),
    refetchInterval: JOB_REFETCH_INTERVAL_MS,
  });
  const events = useQuery({
    queryKey: [...JOB_DETAIL_QUERY_KEY, jobId, "events"],
    queryFn: () => fetchJobEvents(jobId),
    refetchInterval: JOB_REFETCH_INTERVAL_MS,
  });

  const view = deriveJobDetailView(
    { status: detail.status, data: detail.data },
    new Date(),
  );

  let eventsState: JobEventsPanelState;
  if (events.status === "pending") {
    eventsState = { kind: "loading" };
  } else if (events.status === "error" || !events.data || !events.data.ok) {
    eventsState = { kind: "unavailable" };
  } else {
    eventsState = { kind: "ready", events: events.data.events };
  }

  return <JobDetailView view={view} events={eventsState} />;
}
