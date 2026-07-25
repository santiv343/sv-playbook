import { useQuery } from "@tanstack/react-query";

import { fetchJobs } from "./jobs-api.js";
import { deriveJobsView } from "./jobs-view-model.js";
import { JobsListView } from "./JobsListView.js";

// Jobs status page (PKG-101): the minimal human surface over the durable
// job engine. Polls the read API (the worker polls the engine; the page
// polls the API) and renders the honest view-model states.
export const JOBS_QUERY_KEY = ["jobs"] as const;
const JOBS_REFETCH_INTERVAL_MS = 2_000;

export function JobsPage({
  onSelectJob,
}: {
  onSelectJob: (jobId: string) => void;
}) {
  const query = useQuery({
    queryKey: JOBS_QUERY_KEY,
    queryFn: fetchJobs,
    refetchInterval: JOBS_REFETCH_INTERVAL_MS,
  });
  const view = deriveJobsView(
    { status: query.status, data: query.data },
    new Date(),
  );
  return <JobsListView view={view} onSelectJob={onSelectJob} />;
}
