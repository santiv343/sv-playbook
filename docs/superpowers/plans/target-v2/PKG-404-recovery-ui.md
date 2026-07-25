# PKG-404 — Typed recovery UI

**Type:** AFK

**Blocked by:** PKG-400, PKG-401, PKG-402, PKG-405

**Coverage source:** `REQ-027=AC5`; `REQ-028=AC1..AC8`;
`REQ-040=AC7,AC8`
**Outcome:** cada estado failed/blocked/ambiguous ofrece sólo acciones seguras
y evidencia comprensible desde la task UI.

## What to build

- Recovery descriptor read model: code, explanation, evidence, allowed
  operation IDs, authority, consequences.
- Integrar agent/Git recovery operations en Operation Registry.
- Frontend task/job recovery panel con confirmación human-required donde
  corresponda.
- Estados: provider unavailable, timeout, cancelled, workspace preserved,
  candidate verify failed, changes-requested, target-moved, integration
  ambiguous, integrated-not-completed, attempts-exhausted, review-rejected.
- Action progress/receipt y stale-action conflict.
- No mostrar acción si state/authority no aplica.

No generic retry/force/SQL/shell instructions.

## Write scope

- `apps/backend/src/modules/recovery/read-models/`;
- `apps/frontend/src/features/recovery/`;
- `packages/contracts/src/recovery/read-models/`;
- tests/E2E propios.

## Acceptance criteria

- `PKG-404-AC1`: todos los estados enumerados tienen salida o explicit terminal.
- `PKG-404-AC2`: ambiguous integration nunca ofrece retry integrate.
- `PKG-404-AC3`: integrated-not-completed ofrece sólo resume completion.
- `PKG-404-AC4`: stale recovery action devuelve current state/hint.
- `PKG-404-AC5`: unavailable evidence conserva source/freshness.
- `PKG-404-AC6`: UI no instruye terminal/DB/force.
- `PKG-404-AC7`: attempts-exhausted y review-rejected ofrecen únicamente
  replan/abandon con consecuencias y evidence.
- `PKG-404-AC8`: abandonar conserva historia, libera el sprint y nunca se
  presenta como completion.

## Stop conditions

- Recovery requiere operación no especificada por PKG-400/401/405.
- UI debe inferir safety.
- Se propone una acción universal “repair”.

## Completion receipt additions

State→action→authority matrix, screenshots/tests y negative action cases.
