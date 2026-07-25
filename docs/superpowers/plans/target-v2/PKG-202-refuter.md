# PKG-202 — Independent refuter execution

**Type:** AFK

**Blocked by:** PKG-200

**Coverage source:** `REQ-018=AC1..AC6`
**Outcome:** refuter distinto intenta falsificar el plan y produce stage
`refuted` sin sobrescribirlo.

## What to build

- Role config `refuter`.
- Context pack separado: intent, planned artifact, evidence; no planner
  transcript/chain-of-thought.
- `requestRefutation` delegable operation/job.
- Guard session/attempt/producer identity distintos.
- Structured findings con severity, claim, evidence, consequence y suggested
  resolution; puede retornar `no-material-findings` justificado.
- Runtime crea nuevo artifact stage `refuted`.
- UI findings feature autocontenida.

No implementa policy que decida cuándo usar refuter ni si será permanente.

## Write scope

- `apps/backend/src/modules/planning/refuter/`;
- `apps/frontend/src/features/planning/refuter/`;
- `packages/contracts/src/planning/refuter/`;
- refuter role/context fixtures y tests.

## Acceptance criteria

- `PKG-202-AC1`: same planner session/attempt es rechazado.
- `PKG-202-AC2`: refuted artifact conserva plan/digest intactos.
- `PKG-202-AC3`: malformed/unsupported finding no pasa schema.
- `PKG-202-AC4`: refuter no recibe write/materialize/accept capability.
- `PKG-202-AC5`: retry no sobrescribe findings previos.
- `PKG-202-AC6`: UI diferencia finding de evidencia mecánica.

## Stop conditions

- Requiere selection/risk policy.
- Necesita editar plan original.
- “No findings” no puede quedar estructurado/justificado.

## Completion receipt additions

Identity guard evidence, context differences y live/fake findings.
