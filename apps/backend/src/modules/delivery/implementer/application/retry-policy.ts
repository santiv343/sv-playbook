// Retry vs blocked decision (PKG-300, AC11, contract §15): retry conserves
// the task's `position` (it is never re-queued at the back) and consumes
// one unit of the configured attempt budget before a lower-priority task
// is allowed to run; once the budget is exhausted the task moves to
// `blocked`, which immediately frees the delivery slot (a blocked task is
// no longer `ready`, so the scheduler's `WHERE status = 'ready'` filter
// naturally skips it on the very next selection — no starvation of the
// rest of the sprint).

export type RetryOrBlockDecision =
  | { readonly outcome: "retry"; readonly nextAttempt: number }
  | { readonly outcome: "blocked"; readonly reason: string };

export function decideRetryOrBlock(input: {
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
}): RetryOrBlockDecision {
  if (input.attemptsUsed < input.maxAttempts) {
    return { outcome: "retry", nextAttempt: input.attemptsUsed + 1 };
  }
  return {
    outcome: "blocked",
    reason: `attempt budget exhausted (${input.attemptsUsed}/${input.maxAttempts} attempts used)`,
  };
}
