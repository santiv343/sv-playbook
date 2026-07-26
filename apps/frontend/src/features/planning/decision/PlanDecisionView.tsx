import type { PlanBundle, PlanDecisionOutcome } from "./decision-api.js";

export interface PlanDecisionViewProps {
  readonly bundle: PlanBundle;
  // The parent owns the actual accept-plan-v1/reject-plan-v1/amend-plan-v1
  // HumanProposal confirmation call (contract §4: only a human confirms the
  // EXACT digest) — this view only renders the bundle and reports the
  // human's choice + free-text reason, never a copy/pasted transcript
  // (AC7).
  readonly onDecide: (outcome: PlanDecisionOutcome, reason: string) => void;
}

// Renders the EXACT plan bundle the human is confirming — plan
// milestones, refutation findings, and task proposals with their
// dependencies — mechanically distinct sections (AC7: no CLI/transcript,
// just structured data the human reads and a typed decision they submit).
export function PlanDecisionView({ bundle, onDecide }: PlanDecisionViewProps) {
  return (
    <div className="plan-decision-view" data-plan-decision-view>
      <section data-plan-milestones>
        <h3>Plan</h3>
        <ul>
          {bundle.milestones.map((m) => (
            <li key={m.id} data-milestone-id={m.id}>
              {m.description}
            </li>
          ))}
        </ul>
      </section>

      <section data-plan-findings>
        <h3>Refutation findings</h3>
        <ul>
          {bundle.findings.map((f) => (
            <li key={f.findingId} data-finding-id={f.findingId}>
              {f.description}
            </li>
          ))}
        </ul>
      </section>

      <section data-plan-task-proposals>
        <h3>Task proposals</h3>
        <ul>
          {bundle.taskProposals.map((t) => (
            <li key={t.taskId} data-task-proposal-id={t.taskId}>
              <span data-task-proposal-description>{t.description}</span>
              {t.dependsOn.length > 0 && (
                <span data-task-proposal-depends-on={t.dependsOn.join(",")}>
                  {" "}
                  (depends on: {t.dependsOn.join(", ")})
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section data-plan-decision-actions>
        <button
          type="button"
          data-action="accept-plan"
          onClick={() => onDecide("accept", "human confirmed accept-plan-v1")}
        >
          Accept
        </button>
        <button
          type="button"
          data-action="reject-plan"
          onClick={() => onDecide("reject", "human rejected the plan")}
        >
          Reject
        </button>
        <button
          type="button"
          data-action="amend-plan"
          onClick={() => onDecide("amend", "human requested amendments")}
        >
          Amend
        </button>
      </section>
    </div>
  );
}
