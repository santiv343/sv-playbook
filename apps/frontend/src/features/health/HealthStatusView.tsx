import type { HealthViewModel } from "./health-view-model.js";

// Presentational component for the health page. The three observable states
// are visually and semantically distinct; unavailable is never styled or
// worded as healthy.
export function HealthStatusView({ view }: { view: HealthViewModel }) {
  if (view.kind === "loading") {
    return (
      <section data-health-state="loading">
        <h1>System health</h1>
        <p>Checking backend status…</p>
      </section>
    );
  }
  if (view.kind === "unavailable") {
    return (
      <section data-health-state="unavailable">
        <h1>System health</h1>
        <p role="alert">
          Backend unavailable. The system status cannot be determined right now.
        </p>
      </section>
    );
  }
  if (view.kind === "degraded") {
    return (
      <section data-health-state="degraded">
        <h1>System health</h1>
        <p role="alert">Backend is live but not ready.</p>
        <ul>
          <li>config: {view.checks.config}</li>
          <li>database: {view.checks.database}</li>
          <li>migrations: {view.checks.migrations}</li>
        </ul>
        <p>Observed at {view.observedAt}</p>
      </section>
    );
  }
  return (
    <section data-health-state="ready">
      <h1>System health</h1>
      <p>Backend is live and ready.</p>
      <p>Observed at {view.observedAt}</p>
    </section>
  );
}
