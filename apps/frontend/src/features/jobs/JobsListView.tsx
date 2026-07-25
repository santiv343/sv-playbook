import type { JobsViewModel } from "./jobs-view-model.js";

// Presentational jobs list (PKG-101). Every observable state is visually
// and semantically distinct; unavailable is never styled or worded as
// empty, and a ready list always shows its signal metadata (source,
// observedAt, freshness).
export function JobsListView({
  view,
  onSelectJob,
}: {
  view: JobsViewModel;
  onSelectJob: (jobId: string) => void;
}) {
  if (view.kind === "loading") {
    return (
      <section data-jobs-state="loading">
        <h1>Jobs</h1>
        <p>Loading jobs…</p>
      </section>
    );
  }
  if (view.kind === "unavailable") {
    return (
      <section data-jobs-state="unavailable">
        <h1>Jobs</h1>
        <p role="alert">
          Job status unavailable. The jobs signal cannot be determined right
          now.
        </p>
      </section>
    );
  }
  if (view.kind === "unauthenticated") {
    return (
      <section data-jobs-state="unauthenticated">
        <h1>Jobs</h1>
        <p role="alert">Sign in to see job status.</p>
      </section>
    );
  }
  if (view.kind === "empty") {
    return (
      <section data-jobs-state="empty">
        <h1>Jobs</h1>
        <p>No jobs have run yet.</p>
      </section>
    );
  }
  return (
    <section data-jobs-state="ready">
      <h1>Jobs</h1>
      <p
        data-jobs-signal
        data-signal-source={view.signal.source}
        data-signal-freshness={view.signal.freshness}
      >
        Source {view.signal.source} · observed {view.signal.observedAt} ·{" "}
        {view.signal.freshness} ({view.signal.ageSeconds}s old)
      </p>
      <ul>
        {view.jobs.map((job) => (
          <li key={job.id}>
            <button
              type="button"
              data-job-id={job.id}
              data-job-status={job.status}
              onClick={() => onSelectJob(job.id)}
            >
              {job.kind} — {job.status}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
