import { withMutationAndEvent } from "../../../platform/events/event-store.js";
import type { Database } from "../../../platform/postgres/connection.js";
import type {
  MutationAndEvent,
  MutationRunner,
  ProjectsExecutor,
} from "../application/projects-service.js";

// Production mutation runner for the projects service (PKG-021): composes
// PKG-022's withMutationAndEvent — the business mutation and the application
// event commit in one Postgres transaction, under the event-stream writer
// lock, with the payload allowlist enforced on the write path. Since
// PKG-029 merged the S0 tables into DatabaseSchema, the transaction types
// the projects tables directly (no casts).
export function createPostgresMutationRunner(db: Database): MutationRunner {
  async function run<T>(
    event: MutationAndEvent,
    mutate: (exec: ProjectsExecutor) => Promise<T>,
  ): Promise<T> {
    return withMutationAndEvent(db, event, async (trx) => mutate(trx));
  }

  return { run };
}
