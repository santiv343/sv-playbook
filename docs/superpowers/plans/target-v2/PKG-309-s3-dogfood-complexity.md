# PKG-309 — S3 integration, first dogfood and complexity gate

**Type:** HITL gate

**Blocked by:** PKG-300, PKG-301, PKG-302, PKG-303, PKG-304

**Coverage source:** `REQ-010=AC6`; `REQ-021=AC1`; `REQ-022=AC1,AC2`;
`REQ-023=AC3`; `REQ-024=AC2`; `REQ-025=AC3,AC4`; `REQ-026=AC4`;
`REQ-031=AC5..AC8`; `REQ-033=AC7`; `REQ-034=AC1,AC2`
**Outcome:** una task target real completa implementer→review→integration y el
founder acepta o rechaza la complejidad antes de S4.

## What to build

- Registrar delivery plugins/routes/contracts/read models.
- Conectar task state/events/SSE/UI.
- Playwright delivery con fake adapter y un run real OpenCode.
- Dogfood: una mejora pequeña del propio target creada desde planning S2.
- Crash tests en workspace/agent/candidate/review/integration/completion.
- Complexity report:
  - application/platform table counts separados;
  - módulos con lifecycle;
  - engines/worker loops/event streams;
  - state machines/effect kinds;
  - JSONB columns y constraints;
  - mechanisms→use case/consumer/recovery.
- Human checkpoint acepta o bloquea continuar a S4.

Este package no reduce métricas escondiendo invariantes.

## Write scope

- S3 composition roots/routes/exports;
- delivery E2E/fault fixtures;
- complexity report/manifest;
- sólo integration fixes imprescindibles.

## Acceptance criteria

- `PKG-309-AC1`: task real nace de accepted plan y completa desde UI.
- `PKG-309-AC2`: implementer/reviewer sessions son distintas.
- `PKG-309-AC3`: target ref llega al candidate SHA verificado.
- `PKG-309-AC4`: crash integrate→complete muestra integrated y reanuda.
- `PKG-309-AC5`: application tables ≤25 o se detiene para review.
- `PKG-309-AC6`: lifecycle modules ≤10; exactamente un engine/worker/event
  stream.
- `PKG-309-AC7`: cero duplicated state/mechanism without consumer.
- `PKG-309-AC8`: founder registra aceptación explícita del report.

## Stop conditions

- 26–35 tablas sin architecture review.
- >35 tablas sin nueva decisión humana.
- El dogfood requiere CLI/DB/manual agent deployment.
- La única forma de pasar budget es comprimir constraints en JSONB.

## Completion receipt additions

Dogfood task/job/attempt/candidate/review/integration/completion IDs, exact SHAs,
complexity report completo y founder decision reference.
