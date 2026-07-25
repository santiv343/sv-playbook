# PKG-409 — S4 and target-v2 system acceptance

**Type:** HITL gate

**Blocked by:** PKG-403, PKG-404, PKG-405

**Coverage source:** `REQ-001=AC9`; `REQ-002=AC8`; `REQ-008=AC3`;
`REQ-011=AC5,AC6`; `REQ-015=AC3`; `REQ-018=AC4`; `REQ-024=AC4`;
`REQ-026=AC5`; `REQ-027=AC6`; `REQ-028=AC6,AC15`;
`REQ-029=AC1,AC2`; `REQ-030=AC7`; `REQ-031=AC10`; `REQ-032=AC9`;
`REQ-033=AC10`; `REQ-035=AC11,AC12`; `REQ-036=AC6,AC13`;
`REQ-037=AC8,AC10`; `REQ-039=AC14`;
`REQ-040=AC15`
**Outcome:** founder acepta el producto target completo; todo recorrido y
recovery funciona sin legacy.

## What to build

- Registrar recovery/signals/backup/scope surfaces.
- Full Playwright journey:
  bootstrap→project/intent→human-interface→plan→refute→confirm→tasks→
  implementer→candidate→review→integrate→complete→sprint outcome.
- E2E HJ-015: resume, inspect, add/remove/reorder/pause/resume y decision.
- Fault suite: backend restart, provider unavailable, agent crash, verify fail,
  review changes, target moved, integration ambiguous, crash before completion.
- Dead-end suite: attempts exhausted y review rejected continúan otras ready
  tasks, luego replan/abandon permiten alcanzar sprint outcome.
- Backup upload/read-back/rehearsal.
- Final absence check legacy/vocabulary/dependencies.
- Final complexity report and founder acceptance.
- Produce implementation handoff and operational quickstart web-only.

Learning no se implementa ni se presenta como completo.

## Write scope

- final composition roots/routes/exports;
- system E2E/fault fixtures;
- target operational docs;
- final schema/complexity/absence manifests.

## Acceptance criteria

- `PKG-409-AC1`: full journey pasa desde fresh clone/DB.
- `PKG-409-AC2`: restart en durable boundaries no pide repetir intent.
- `PKG-409-AC3`: human-interface nunca impersona human.
- `PKG-409-AC4`: planner/refuter/reviewer independence comprobada.
- `PKG-409-AC5`: integrate/completion crash recovery comprobado.
- `PKG-409-AC6`: cada fault enumerado tiene UI recovery honesta.
- `PKG-409-AC7`: backup restaura.
- `PKG-409-AC8`: build/typecheck/lint/test/verify green.
- `PKG-409-AC9`: target runtime, API y product copy no contienen legacy ni
  vocabulario packet/dispatch/promotion; audit y removal docs quedan excluidos.
- `PKG-409-AC10`: complexity gate sigue dentro de presupuesto.
- `PKG-409-AC11`: founder acepta o rechaza con receipt.
- `PKG-409-AC12`: sprint outcome distingue completion mecánico de aceptación
  humana y el rechazo abre corrección sin rollback silencioso.
- `PKG-409-AC13`: verify fail y changes-requested producen un nuevo attempt
  automático acotado, y el recorrido puede terminar sin lanzamiento humano.
- `PKG-409-AC14`: reorder cambia la próxima task exacta; retry es acotado y
  blocked no ocupa el delivery slot.
- `PKG-409-AC15`: attempts-exhausted/review-rejected se resuelven por
  replan/abandon y el outcome conserva la desviación.

## Stop conditions

- Cualquier acceptance necesita CLI/DB/manual agent launch.
- Learning se necesita para declarar delivery cycle usable.
- Un fault sólo puede “resolverse” ocultándolo o reintentando ciegamente.

## Completion receipt additions

Full trace, fault matrix, restore receipt, absence/complexity reports y human
acceptance reference.
