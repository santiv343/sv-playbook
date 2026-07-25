# PKG-203 — Human plan decision and task materialization

**Type:** AFK

**Blocked by:** PKG-201, PKG-202

**Coverage source:** `REQ-019=AC1,AC2,AC6,AC7`; `REQ-020=AC3..AC5,AC8`;
`REQ-039=AC8`
**Outcome:** human confirma/rechaza/amenda el bundle exacto y una confirmación
materializa sprint/tasks una sola vez.

## What to build

- Tablas `sprints`, `tasks`, `task_dependencies` (migration prefix `070`).
- HumanProposal para `accept-plan-v1`, `reject-plan-v1`,
  `amend-plan-v1`.
- Confirmation exacta crea stage `decided`.
- `materializeSprintAndTasks` system-only e idempotente por decided artifact.
- Deterministic IDs derivados de proposal identity; duplicate call retorna
  prior receipt.
- Task fields mínimos: title, objective, requirements, acceptance, write scope,
  dependencies, `position`, status/version, intent/plan refs.
- Tasks sin dependencies quedan `ready`; las demás `planned`. La transición de
  dependents se deriva de completion, no de una acción humana.
- `position` es única dentro del sprint y sigue el orden exacto del accepted
  plan; empates son schema errors, no orden implícito.
- Frontend plan/refutation decision + sprint/task board feature.
- Eventos `PlanAccepted/Rejected`, `SprintMaterialized`, `TaskMaterialized`.

No agrega reorder/pause policies avanzadas; sólo datos mínimos para primer
ciclo.

## Write scope

- `apps/backend/src/modules/{planning/decision,tasks}/`;
- `apps/frontend/src/features/{planning/decision,tasks}/`;
- `packages/contracts/src/{planning/decision,tasks}/`;
- migration `070_*`;
- tests propios.

## Acceptance criteria

- `PKG-203-AC1`: stale intent/plan/digest bloquea confirmation.
- `PKG-203-AC2`: agent no acepta/rechaza plan.
- `PKG-203-AC3`: accept materializa proposals exactas una sola vez.
- `PKG-203-AC4`: dependencies inválidas/cycle se rechazan antes de writes.
- `PKG-203-AC5`: cada task referencia intent y decided artifact exactos.
- `PKG-203-AC6`: reject no crea sprint/tasks.
- `PKG-203-AC7`: UI no requiere copy/paste/transcript.
- `PKG-203-AC8`: materialización conserva positions exactas y rechaza
  duplicadas/ausentes.

## Stop conditions

- Requiere workflow/policy engine general.
- Task fields divergen del planning contract sin nueva human decision.
- Idempotency requiere tabla genérica adicional.

## Completion receipt additions

Task state/constraint manifest, materialization mapping y idempotency receipt.
