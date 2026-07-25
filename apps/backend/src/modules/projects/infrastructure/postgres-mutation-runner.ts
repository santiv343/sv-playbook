import {
  asEventDatabase,
  withMutationAndEvent,
} from "../../../platform/events/event-store.js";
import type { Database } from "../../../platform/postgres/connection.js";
import type {
  MutationAndEvent,
  MutationRunner,
  ProjectsExecutor,
} from "../application/projects-service.js";
import { asProjectsTransaction } from "./projects-database.js";

// Production mutation runner for the projects service (PKG-021): composes
// PKG-022's withMutationAndEvent — the business mutation and the application
// event commit in one Postgres transaction, under the event-stream writer
// lock, with the payload allowlist enforced on the write path.
export function createPostgresMutationRunner(db: Database): MutationRunner {
  const eventDb = asEventDatabase(db);

  async function run<T>(
    event: MutationAndEvent,
    mutate: (exec: ProjectsExecutor) => Promise<T>,
  ): Promise<T> {
    return withMutationAndEvent(eventDb, event, async (trx) =>
      mutate(asProjectsTransaction(trx)),
    );
  }

  return { run };
}
