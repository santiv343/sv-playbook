import type {
  OperationExecutionOutcome,
  OperationHandlers,
} from "../../../authority/application/authority-service.js";
import type { CandidatesRepository } from "./candidates-repository.js";

// Candidate read operation descriptor (PKG-301), following the same
// registry shape as `project-operation-handlers.ts` — this package does
// NOT wire it into the live authority registry (composition roots are out
// of write scope, same deferral PKG-300 documented for its own worker
// wiring); it declares the read-only operation in the shape the
// slice-integration package expects to register.
export interface CandidateOperationHandlersDeps {
  readonly repository: CandidatesRepository;
}

export function createCandidateOperationHandlers(
  deps: CandidateOperationHandlersDeps,
): OperationHandlers {
  const { repository } = deps;

  return new Map([
    [
      "candidates.get",
      {
        async execute(ctx): Promise<OperationExecutionOutcome> {
          const { candidateId } = ctx.input as { candidateId: string };
          const candidate = await repository.getCandidate(candidateId);
          if (!candidate) {
            return { ok: false, reason: "not-found" };
          }
          return { ok: true, output: { candidate } };
        },
      },
    ],
    [
      "candidates.listForTask",
      {
        async execute(ctx): Promise<OperationExecutionOutcome> {
          const { taskId } = ctx.input as { taskId: string };
          const candidates = await repository.listCandidatesForTask(taskId);
          return { ok: true, output: { candidates } };
        },
      },
    ],
  ]);
}
