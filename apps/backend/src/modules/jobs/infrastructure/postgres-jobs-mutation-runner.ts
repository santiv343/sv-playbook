import type { Database } from "../../../platform/postgres/connection.js";
import type { JobsMutationRunner } from "../application/job-engine.js";

// Production mutation runner for the job engine (PKG-101): one Postgres
// transaction per engine operation. Every job/step transition, its
// job_events audit rows, the append-only attempt rows and the app_events
// mirror (via the platform event store's insertAppEvent, which carries the
// PKG-022 writer lock and payload allowlist) commit or roll back TOGETHER
// inside this transaction — that is the AC3 atomicity guarantee. The
// withMutationAndEvent helper composes the same primitives for
// single-event mutations; job operations emit a variable number of events,
// so the engine inserts them explicitly on this transaction.
export function createPostgresJobsMutationRunner(
  db: Database,
): JobsMutationRunner {
  return {
    run: (mutate) => db.transaction().execute((trx) => mutate(trx)),
  };
}
