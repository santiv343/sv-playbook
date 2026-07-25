# PKG-209 — S2 composition and acceptance

**Type:** AFK gate

**Blocked by:** PKG-203

**Coverage source:** `REQ-009=AC3`; `REQ-016=AC5,AC6`;
`REQ-017=AC1,AC5`; `REQ-018=AC2`; `REQ-019=AC3`; `REQ-020=AC4,AC5`;
`REQ-032=AC7`; `REQ-033=AC8`
**Outcome:** human-interface dispara planner/refuter; human acepta y aparecen
sprint/tasks recuperables sin glue manual.

## What to build

- Registrar artifacts/planner/refuter/decision/tasks.
- Conectar operation authority exacta.
- Navegación conversation→plan→findings→proposal→board.
- Playwright real/fake deterministic S2.
- Crash/restart en planner completion, refuter completion y materialization.
- Actualizar schema budget: 16 application tables.

No agrega features/policies.

## Write scope

- S2 composition roots/routes/exports;
- S2 E2E/fault fixtures;
- schema/module budget.

## Acceptance criteria

- `PKG-209-AC1`: una request desde human-interface completa planning/refutation.
- `PKG-209-AC2`: planner/refuter sessions son distintas.
- `PKG-209-AC3`: human click confirma artifact exacto.
- `PKG-209-AC4`: board coincide exactamente con task proposals.
- `PKG-209-AC5`: restart en tres fronteras no duplica artifacts/tasks.
- `PKG-209-AC6`: intent amend invalida continuación stale.
- `PKG-209-AC7`: no CLI/DB/glue manual.
- `PKG-209-AC8`: no policy/learning agregado.

## Stop conditions

- S2 requiere más de 16 application tables.
- Una acceptance depende de live model wording no determinista.
- Refuter usa producer identity.

## Completion receipt additions

Full trace IDs/digests, restart matrix, schema/module counts y first-cycle
limitations.
