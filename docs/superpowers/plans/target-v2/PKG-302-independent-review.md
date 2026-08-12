# PKG-302 — Independent candidate review

**Type:** AFK

**Blocked by:** PKG-301

**Coverage source:** `REQ-024=AC1..AC6`; `REQ-028=AC8,AC9`;
`REQ-036=AC7,AC8`; `REQ-040=AC8,AC9`
**Outcome:** reviewer distinto juzga el candidate exacto y produce verdict
immutable sin editar.

## What to build

- Tabla `reviews` (migration prefix `100`).
- Role `reviewer`; context pack exact candidate/diff/requirements/verify
  evidence/principles.
- Guard producer session/attempt/role distintos.
- Reviewer workspace read-only/detached en candidate SHA.
- Structured verdict `approved | changes-requested | rejected` con findings,
  test-quality judgment, risk y evidence refs.
- Agent output validado; runtime liga review al candidate exacto.
- No cambia target ni completa/integrate task.
- `changes-requested` vuelve task a `ready` con findings en el próximo context
  pack si queda budget; `rejected` deja `blocked` con reason
  `review-rejected`; budget agotado usa `attempts-exhausted`.
- Review detail API descriptor.

## Write scope

- `apps/backend/src/modules/delivery/review/`;
- `packages/contracts/src/delivery/review/`;
- migration `100_*`;
- tests propios.

## Acceptance criteria

- `PKG-302-AC1`: same producer session/attempt es rechazado.
- `PKG-302-AC2`: reviewer input/HEAD coincide con candidate SHA.
- `PKG-302-AC3`: reviewer no tiene edit/integrate/complete capabilities.
- `PKG-302-AC4`: malformed verdict no crea review.
- `PKG-302-AC5`: review immutable liga candidate/verify exactos.
- `PKG-302-AC6`: changes-requested conserva workspace/task recuperables.
- `PKG-302-AC7`: nuevo implementer attempt recibe candidate/review/verify
  previos sin mutarlos.
- `PKG-302-AC8`: budget configurado agotado o rejected termina blocked con
  proposal/recovery, nunca en retry infinito.
- `PKG-302-AC9`: review-rejected conserva verdict/evidence y expone reason
  estable consumible por blocked-task recovery.

## Stop conditions

- Reviewer comparte provider session con implementer.
- Requiere editar para “arreglar y aprobar”.
- Verdict se infiere de prosa libre.

## Completion receipt additions

Identity comparison, read-only evidence y verdict fixtures.
