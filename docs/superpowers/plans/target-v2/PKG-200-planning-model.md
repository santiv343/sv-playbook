# PKG-200 — Immutable artifacts and planning-cycle-v1

**Type:** AFK

**Blocked by:** PKG-109

**Coverage source:** `REQ-016=AC1..AC6`
**Outcome:** existe un contrato planning acumulativo mínimo, immutable,
digestado y ligado a intent exacta.

## What to build

- Tabla `artifacts` (migration prefix `060`).
- Artifact immutable: kind/schema version/value canonical/digest/producer
  principal+attempt/parent refs/timestamps.
- Contrato `planning-cycle-v1` con stages:
  `intent-snapshot | planned | refuted | decided`.
- Campos exactos del implementation contract.
- Artifact service create/get/verify lineage; no generic mutation.
- Planning read API descriptor y frontend artifact view/diff fixture.
- Intent amend marca/deriva stale al leer/usar artifact cuyo intent digest no
  coincide; no reescribe artifact.

V1 no agrega scoring, policy, multiple refutations o universal finding
resolution.

## Write scope

- `apps/backend/src/modules/artifacts/`;
- `apps/backend/src/modules/planning/model/`;
- `apps/frontend/src/features/planning/artifacts/`;
- `packages/contracts/src/{artifacts,planning}/`;
- migration `060_*`;
- tests propios.

## Acceptance criteria

- `PKG-200-AC1`: mismo canonical value produce mismo digest.
- `PKG-200-AC2`: artifact usado no puede mutarse.
- `PKG-200-AC3`: cada stage conserva campos previos y producer identity.
- `PKG-200-AC4`: invalid stage/schema/lineage falla mecánicamente.
- `PKG-200-AC5`: intent amend vuelve artifact stale al intentar continuar.
- `PKG-200-AC6`: view muestra provenance/digest/value sin transcript.

## Stop conditions

- Propone guardar plans en conversation messages.
- Usa un envelope `kind+payload` sin schema semántico.
- Requiere más de una tabla.

## Completion receipt additions

JSON schemas/stage transition table, digest algorithm y stale proof.
