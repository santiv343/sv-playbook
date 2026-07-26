import type {
  DeliveryViewModel,
  DeliveryViewModelReady,
} from "./delivery-view-model.js";

// PKG-304: Delivery timeline view
// Renders the full task delivery pipeline: workspace → job/attempt → candidate
// → verify → review → integration → completion.
//
// AC2: "Integrado" and "Completado" are visually distinct (different styling)
// AC3: "unavailable" never renders as green/zero — distinct visual treatment
// AC4: raw agent output is marked as unverified, distinct from mechanical receipt
// AC6: semantic HTML/ARIA roles for keyboard/screen-reader navigation

function DeliveryTimelineReady({ view }: { view: DeliveryViewModelReady }) {
  return (
    <article
      className="delivery-timeline"
      data-delivery-timeline
      data-task-id={view.taskId}
      data-phase={view.phase}
      role="region"
      aria-label={`Task ${view.taskTitle} delivery timeline`}
    >
      <header>
        <h2>{view.taskTitle}</h2>
        <p
          data-delivery-signal
          data-signal-source={view.signal.source}
          data-signal-freshness={view.signal.freshness}
        >
          Source {view.signal.source} · observed {view.signal.observedAt} ·{" "}
          {view.signal.freshness} ({view.signal.ageSeconds}s old)
        </p>
      </header>

      <nav aria-label="Delivery pipeline stages">
        <ol className="delivery-pipeline" data-delivery-pipeline role="list">
          {/* Stage 1: Workspace */}
          <li
            className={`stage ${view.hasWorkspace ? "active" : "pending"}`}
            data-stage="workspace"
            data-stage-status={view.hasWorkspace ? "ready" : "unavailable"}
            role="listitem"
          >
            <h3>Workspace</h3>
            {view.hasWorkspace ? (
              <p data-stage-content="ready">
                ✓ Workspace ready (ID: {view.taskId.substring(0, 8)})
              </p>
            ) : (
              <p data-stage-content="unavailable" role="alert">
                — Not yet allocated
              </p>
            )}
          </li>

          {/* Stage 2: Implementation */}
          <li
            className={`stage ${
              !view.hasWorkspace
                ? "pending"
                : view.isImplementing
                  ? "active"
                  : "completed"
            }`}
            data-stage="implementing"
            data-stage-status={
              !view.hasWorkspace
                ? "unavailable"
                : view.isImplementing
                  ? "in-progress"
                  : "completed"
            }
            role="listitem"
          >
            <h3>Implementing</h3>
            {!view.hasWorkspace ? (
              <p data-stage-content="unavailable" role="alert">
                — Awaiting workspace
              </p>
            ) : view.isImplementing ? (
              <p data-stage-content="in-progress">⏳ Implementer running…</p>
            ) : view.hasCandidate ? (
              <p data-stage-content="completed">✓ Candidate created</p>
            ) : (
              <p data-stage-content="pending">
                — Job completed, candidate pending
              </p>
            )}
          </li>

          {/* Stage 3: Verify */}
          <li
            className={`stage ${
              view.hasCandidate
                ? view.verify.status === "running"
                  ? "active"
                  : "completed"
                : "pending"
            }`}
            data-stage="verify"
            data-stage-status={
              !view.hasCandidate
                ? "unavailable"
                : view.verify.status === "running"
                  ? "in-progress"
                  : view.verify.status === "succeeded"
                    ? "completed"
                    : view.verify.status === "failed"
                      ? "failed"
                      : "unavailable"
            }
            role="listitem"
          >
            <h3>Verify</h3>
            {!view.hasCandidate ? (
              <p data-stage-content="unavailable" role="alert">
                — Awaiting candidate
              </p>
            ) : view.verify.status === "not-started" ? (
              <p data-stage-content="unavailable" role="alert">
                — Not started
              </p>
            ) : view.verify.status === "running" ? (
              <p data-stage-content="in-progress">⏳ Verifying…</p>
            ) : view.verify.status === "succeeded" ? (
              <p data-stage-content="completed">✓ Verification passed</p>
            ) : view.verify.status === "failed" ? (
              <p data-stage-content="failed">✗ Verification failed</p>
            ) : null}

            {view.verify.hasRawOutput && (
              <details data-verify-output>
                <summary>
                  {view.verify.isAgentAssertion
                    ? "Agent assertion (unverified)"
                    : "Mechanical verification"}
                </summary>
                <pre
                  data-output-kind={
                    view.verify.isAgentAssertion ? "agent" : "mechanical"
                  }
                >
                  {JSON.stringify(view.verify.agentOutput, null, 2)}
                </pre>
              </details>
            )}
          </li>

          {/* Stage 4: Review */}
          <li
            className={`stage ${
              view.verify.status === "succeeded"
                ? view.review.status === "in-progress"
                  ? "active"
                  : "completed"
                : "pending"
            }`}
            data-stage="review"
            data-stage-status={
              view.verify.status !== "succeeded"
                ? "unavailable"
                : view.review.status === "in-progress"
                  ? "in-progress"
                  : view.review.status === "approved"
                    ? "completed"
                    : view.review.status === "rejected"
                      ? "rejected"
                      : view.review.status === "changes-requested"
                        ? "changes-requested"
                        : "unavailable"
            }
            role="listitem"
          >
            <h3>Review</h3>
            {view.verify.status !== "succeeded" ? (
              <p data-stage-content="unavailable" role="alert">
                — Awaiting verification
              </p>
            ) : view.review.status === "not-started" ? (
              <p data-stage-content="unavailable" role="alert">
                — Not started
              </p>
            ) : view.review.status === "in-progress" ? (
              <p data-stage-content="in-progress">⏳ Review in progress…</p>
            ) : view.review.status === "approved" ? (
              <p data-stage-content="completed">✓ Approved</p>
            ) : view.review.status === "rejected" ? (
              <p data-stage-content="rejected">✗ Rejected</p>
            ) : view.review.status === "changes-requested" ? (
              <p data-stage-content="changes-requested">⟳ Changes requested</p>
            ) : null}
            {view.review.reason && (
              <p data-review-reason>{view.review.reason}</p>
            )}
          </li>

          {/* Stage 5: Integration (AC2: distinct from Completion) */}
          <li
            className={`stage ${
              view.review.verdict === "approved"
                ? view.integration.status === "in-progress"
                  ? "active"
                  : view.integration.status === "completed"
                    ? "completed"
                    : "pending"
                : "pending"
            }`}
            data-stage="integration"
            data-stage-status={
              view.review.verdict !== "approved"
                ? "unavailable"
                : view.integration.outcome === "ambiguous"
                  ? "critical"
                  : view.integration.outcome === "target-moved"
                    ? "warning"
                    : view.integration.outcome === "rejected"
                      ? "failed"
                      : view.integration.outcome === "integrated" ||
                          view.integration.outcome === "already-integrated"
                        ? "completed"
                        : view.integration.status === "in-progress"
                          ? "in-progress"
                          : view.integration.status === "failed"
                            ? "failed"
                            : "unavailable"
            }
            data-integration-outcome={view.integration.outcome ?? undefined}
            data-integration-state={
              view.integration.outcome === "integrated"
                ? "integrado"
                : "pending"
            }
            role="listitem"
          >
            <h3>Integrating</h3>
            {view.review.verdict !== "approved" ? (
              <p data-stage-content="unavailable" role="alert">
                — Awaiting approval
              </p>
            ) : view.integration.outcome === "ambiguous" ? (
              <p
                data-stage-content="critical"
                data-outcome="ambiguous"
                role="alert"
              >
                ⚠ Ambiguous — requires human reconciliation
              </p>
            ) : view.integration.outcome === "target-moved" ? (
              <p
                data-stage-content="warning"
                data-outcome="target-moved"
                role="alert"
              >
                ⚠ Target moved — re-verify and re-review required
              </p>
            ) : view.integration.outcome === "rejected" ? (
              <p
                data-stage-content="failed"
                data-outcome="rejected"
                role="alert"
              >
                ✗ Integration rejected
              </p>
            ) : view.integration.outcome === "already-integrated" ? (
              <p
                data-stage-content="completed"
                data-outcome="already-integrated"
              >
                ✓ Already integrated (idempotent)
              </p>
            ) : view.integration.outcome === "integrated" ? (
              <p data-stage-content="completed" data-state="integrado">
                ✓ Integrado (code in target)
              </p>
            ) : view.integration.status === "not-started" ? (
              <p data-stage-content="unavailable" role="alert">
                — Not started
              </p>
            ) : view.integration.status === "in-progress" ? (
              <p data-stage-content="in-progress">⏳ Integrating…</p>
            ) : view.integration.status === "failed" ? (
              <p data-stage-content="failed">✗ Integration failed</p>
            ) : null}
            {view.integration.hasReceipt && (
              <details data-integration-receipt>
                <summary>Integration receipt</summary>
                <pre>{JSON.stringify(view.integration.receipt, null, 2)}</pre>
              </details>
            )}
          </li>

          {/* Stage 6: Completion (AC2: distinct from Integration) */}
          <li
            className={`stage ${
              view.integration.status === "completed"
                ? view.phase === "completed"
                  ? "completed"
                  : "active"
                : "pending"
            }`}
            data-stage="completion"
            data-stage-status={
              view.integration.status !== "completed"
                ? "unavailable"
                : view.phase === "completed"
                  ? "completed"
                  : "pending"
            }
            data-completion-state={
              view.phase === "completed" ? "completado" : "pending"
            }
            role="listitem"
          >
            <h3>Completion</h3>
            {view.integration.status !== "completed" ? (
              <p data-stage-content="unavailable" role="alert">
                — Awaiting integration
              </p>
            ) : view.phase === "completed" ? (
              <p data-stage-content="completed" data-state="completado">
                ✓ Completado (task complete)
              </p>
            ) : (
              <p data-stage-content="pending">
                — Integrated, awaiting completion marker
              </p>
            )}
          </li>
        </ol>
      </nav>
    </article>
  );
}

export function DeliveryTimelineView({ view }: { view: DeliveryViewModel }) {
  if (view.kind === "loading") {
    return (
      <section data-delivery-state="loading">
        <h2>Delivery Timeline</h2>
        <p>Loading timeline…</p>
      </section>
    );
  }

  if (view.kind === "unavailable") {
    return (
      <section data-delivery-state="unavailable">
        <h2>Delivery Timeline</h2>
        <p role="alert">
          Delivery timeline unavailable. The delivery signal cannot be
          determined right now.
        </p>
      </section>
    );
  }

  if (view.kind === "unauthenticated") {
    return (
      <section data-delivery-state="unauthenticated">
        <h2>Delivery Timeline</h2>
        <p role="alert">Sign in to see delivery timeline.</p>
      </section>
    );
  }

  if (view.kind === "not-found") {
    return (
      <section data-delivery-state="not-found">
        <h2>Delivery Timeline</h2>
        <p role="alert">This task does not exist.</p>
      </section>
    );
  }

  if (view.kind !== "ready") {
    return (
      <section data-delivery-state="unknown">
        <h2>Delivery Timeline</h2>
        <p>Unknown state</p>
      </section>
    );
  }

  return <DeliveryTimelineReady view={view as DeliveryViewModelReady} />;
}
