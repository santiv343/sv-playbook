import { withMutationAndEvent } from "../../../platform/events/event-store.js";
import type { Database } from "../../../platform/postgres/connection.js";
import type {
  ConversationsExecutor,
  MutationAndEvent,
  MutationRunner,
} from "../application/conversations-service.js";

// Production mutation runner for the conversations service (PKG-102):
// composes PKG-022's withMutationAndEvent — the business mutation and the
// application event commit in one Postgres transaction, under the
// event-stream writer lock, with the payload allowlist enforced on the
// write path (a rejected event rolls the mutation back with it).
export function createPostgresMutationRunner(db: Database): MutationRunner {
  async function run<T>(
    event: MutationAndEvent,
    mutate: (exec: ConversationsExecutor) => Promise<T>,
  ): Promise<T> {
    return withMutationAndEvent(db, event, async (trx) => mutate(trx));
  }

  return { run };
}
