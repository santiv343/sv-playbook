# PKG-405 — Complete human scope surface

**Type:** AFK

**Blocked by:** PKG-309

**Coverage source:** `REQ-028=AC9..AC11`; `REQ-029=AC1..AC6`;
`REQ-035=AC7,AC8`; `REQ-039=AC3`;
`REQ-040=AC9..AC11`
**Outcome:** desde web el human agrega/elimina/reordena/pausa/reanuda scope,
acepta o pide cambios sobre el outcome final del sprint y nunca usa DB/CLI.

## What to build

- Agregar `paused` al Task contract/state con transiciones explícitas.
- Artifact `scope-amendment-v1` en tabla artifacts existente.
- Human-required operations propose/confirm:
  add task, cancel/remove unstarted task, reorder, pause, resume,
  replan/abandon blocked task.
- Scope amendment referencia active intent/decided plan y exact affected task
  versions; confirmation CAS crea events y actualiza/materializa tasks.
- Preferencias que cambian el producto se expresan como intent amendment; no
  generic settings blob/policy engine.
- Cancel sólo admite `planned | ready | paused`. Para blocked reason
  `attempts-exhausted | review-rejected`, proposal exacta:
  - replan crea planning correctivo y, al aceptar replacements, liga la
    original y la mueve a `abandoned`;
  - abandon mueve `blocked→abandoned`, conservando toda evidencia.
- Al quedar todas las tasks `completed | cancelled | abandoned`, generar
  `sprint-outcome-v1` con
  lineage/evidence/deviations/risks, human-attention/quality metrics y mover
  sprint a `awaiting-acceptance`.
- HumanProposal `accept-sprint-outcome` confirma/rechaza digest y versión
  exactos.
- Confirmar mueve sprint a `accepted`; rechazar a `changes-requested` y
  solicita planning correctivo sin revertir Git ni reabrir tasks.
- Frontend board controls, diff/proposal y stale conflict recovery.
- Crear/reanudar project ya cubierto por S0; este package completa HJ-015
  scope operations.

No permite eliminar historia ni modificar running/integrated task como si no
hubiera ocurrido. `abandoned` aparece como desviación, nunca como success.

## Write scope

- `apps/backend/src/modules/tasks/scope/`;
- `apps/backend/src/modules/planning/outcomes/`;
- `apps/frontend/src/features/tasks/scope/`;
- `apps/frontend/src/features/planning/outcomes/`;
- `packages/contracts/src/tasks/scope/`;
- `packages/contracts/src/planning/outcomes/`;
- tests propios.

## Acceptance criteria

- `PKG-405-AC1`: toda operación es human-required con exact proposal.
- `PKG-405-AC2`: stale plan/task version falla sin partial writes.
- `PKG-405-AC3`: add/reorder/pause/resume sobreviven restart.
- `PKG-405-AC4`: remove sólo cancela unstarted; historia permanece.
- `PKG-405-AC5`: running scope change bloquea o crea explicit follow-up.
- `PKG-405-AC6`: preferences usan intent amendment, no hidden config.
- `PKG-405-AC7`: sprint outcome sólo se emite cuando cada task está completed,
  cancelled o abandoned y referencia receipts exactos.
- `PKG-405-AC8`: accept/reject sobre digest stale falla; reject no toca Git,
  no reabre tasks y crea una solicitud durable de planning correctivo.
- `PKG-405-AC9`: cancel rechaza una task iniciada; blocked sólo admite
  replan/abandon con proposal exacta.
- `PKG-405-AC10`: abandon conserva attempts/candidates/reviews y permite
  producir outcome que destaca la desviación.
- `PKG-405-AC11`: accepted replacement plan liga replacements y abandona la
  original atómicamente; stale plan no cambia ninguna task.

## Stop conditions

- Requiere policy engine.
- Propone borrar tasks/events.
- Mutación no puede explicar lineage.

## Completion receipt additions

Transition/authority matrix, E2E de cada HJ-015 scope action y outcome receipt.
