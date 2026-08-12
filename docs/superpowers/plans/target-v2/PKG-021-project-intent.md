# PKG-021 — Durable project and intent

**Type:** AFK

**Blocked by:** PKG-020, PKG-022

**Coverage source:** `REQ-005=AC1..AC6`
**Outcome:** human crea/reanuda project y enmienda una intent append-only con
CAS desde una feature web autocontenida.

## What to build

- Tablas `projects`, `intent_versions` (migration prefix `020`).
- Una active intent version por project, impuesta en transaction/constraint.
- Use cases create/list/resume project, get intent y amend intent.
- Canonical payload + digest + parent + reason + human author.
- Expected version obligatorio; conflicto devuelve current version y hint.
- Eventos seguros `ProjectCreated`, `IntentAmended`.
- Feature frontend project/intent con version, digest, diff y conflict UI.
- Plugin/route descriptors exportables; no composition global.

S0 permite human directo. S1 reutiliza el mismo amend use case detrás de
HumanProposal; no se crea una ruta paralela.

## Write scope

- `apps/backend/src/modules/projects/`;
- `apps/frontend/src/features/projects/`;
- `packages/contracts/src/projects/`;
- migration `020_*`;
- tests propios.

## Acceptance criteria

- `PKG-021-AC1`: create genera project + intent v1 + event atómicos.
- `PKG-021-AC2`: dos amendments concurrentes; exactamente uno gana.
- `PKG-021-AC3`: historia es append-only y digest reproducible.
- `PKG-021-AC4`: restart reanuda la misma active version.
- `PKG-021-AC5`: UI muestra conflict/diff sin perder draft humano.
- `PKG-021-AC6`: otro/invalid human session no accede al project.

## Stop conditions

- Requiere plan/task schema.
- Propone mutar intent rows existentes.
- Introduce “latest artifact” como autoridad.

## Completion receipt additions

Intent canonical schema, CAS SQL/transaction evidence y conflict E2E.
