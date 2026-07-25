import type { JobEventView } from "@sv-playbook/contracts/jobs";

import type { JobDetailViewModel } from "./jobs-view-model.js";

// Presentational job detail (PKG-101): job status, per-step effect triple
// (key, state, receipt) and the append-only audit events. Unavailable and
// not-found are distinct honest states, never rendered as data.
export type JobEventsPanelState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly events: JobEventView[] };

export function JobDetailView({
  view,
  events,
}: {
  view: JobDetailViewModel;
  events: JobEventsPanelState;
}) {
  if (view.kind === "loading") {
    return (
      <section data-job-state="loading">
        <h1>Job</h1>
        <p>Loading job…</p>
      </section>
    );
  }
  if (view.kind === "unavailable") {
    return (
      <section data-job-state="unavailable">
        <h1>Job</h1>
        <p role="alert">
          Job status unavailable. The jobs signal cannot be determined right
          now.
        </p>
      </section>
    );
  }
  if (view.kind === "unauthenticated") {
    return (
      <section data-job-state="unauthenticated">
        <h1>Job</h1>
        <p role="alert">Sign in to see job status.</p>
      </section>
    );
  }
  if (view.kind === "not-found") {
    return (
      <section data-job-state="not-found">
        <h1>Job</h1>
        <p role="alert">This job does not exist.</p>
      </section>
    );
  }
  const { job } = view;
  return (
    <section data-job-state="ready" data-job-status={job.status}>
      <h1>Job {job.kind}</h1>
      <p
        data-job-signal
        data-signal-source={view.signal.source}
        data-signal-freshness={view.signal.freshness}
      >
        Source {view.signal.source} · observed {view.signal.observedAt} ·{" "}
        {view.signal.freshness} ({view.signal.ageSeconds}s old)
      </p>
      <p data-job-detail-status>
        Status: {job.status}
        {job.detail ? ` — ${job.detail}` : ""}
      </p>
      <h2>Steps</h2>
      <ul>
        {job.steps.map((step) => (
          <li
            key={step.id}
            data-step-seq={step.seq}
            data-step-status={step.status}
            data-effect-key={step.effectKey}
            data-effect-state={step.effectState}
          >
            Step {step.seq} ({step.kind}) — {step.status} · effect{" "}
            {step.effectState} · attempt {step.currentAttempt}
          </li>
        ))}
      </ul>
      <h2>Events</h2>
      {events.kind === "loading" && <p data-job-events="loading">Loading…</p>}
      {events.kind === "unavailable" && (
        <p data-job-events="unavailable" role="alert">
          Audit events unavailable.
        </p>
      )}
      {events.kind === "ready" && (
        <ol data-job-events="ready">
          {events.events.map((event) => (
            <li key={event.sequence} data-event-sequence={event.sequence}>
              #{event.sequence} {event.eventType} — {event.occurredAt}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
