# PKG-304 — Delivery read models and UI

**Type:** AFK

**Blocked by:** PKG-209

**Coverage source:** `REQ-007=AC5`; `REQ-026=AC1,AC2`;
`REQ-027=AC1..AC4`; `REQ-029=AC6`
**Outcome:** frontend muestra el recorrido delivery completo mediante contratos
y fixtures, listo para conectarse en PKG-309.

## What to build

- Task detail layout y read-model contracts para:
  task, job/attempt, workspace, implementer progress, candidate, verify, review,
  integration y completion.
- Estados canónicos; especialmente
  `Verificando → Integrando → Integrado → Completado`.
- Provenance/source/freshness/unavailable badges.
- Raw provider output marcado unverified.
- Recovery action placeholders tipados, invisibles si no aplican.
- Component tests y fixtures para success, failed, target-moved, ambiguous,
  integrated-not-completed y provider unavailable.

Usar API client interfaces; no inventar endpoints/state distintos al contract.

## Write scope

- `apps/frontend/src/features/delivery/`;
- `packages/contracts/src/delivery/read-models/`;
- component tests/story fixtures.

No editar router global ni backend.

## Acceptance criteria

- `PKG-304-AC1`: todos los estados contract tienen representación.
- `PKG-304-AC2`: integrated y completed son visualmente distintos.
- `PKG-304-AC3`: unavailable nunca aparece green/zero.
- `PKG-304-AC4`: agent assertion y mechanical receipt se distinguen.
- `PKG-304-AC5`: fixtures no contienen state literal duplicado fuera contracts.
- `PKG-304-AC6`: keyboard/screen-reader navigation cubre timeline/actions.

## Stop conditions

- Requiere cambiar backend contract.
- Propone polling duplicado en vez de SSE/query invalidation.
- Crea una pantalla por lease/claim interno.

## Completion receipt additions

State coverage matrix y accessibility/component test outputs.
