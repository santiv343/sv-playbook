# PKG-029 — S0 composition and acceptance

**Type:** AFK gate

**Blocked by:** PKG-020, PKG-021, PKG-022

**Coverage source:** `REQ-003=AC1,AC2,AC7`; `REQ-004=AC2,AC5`;
`REQ-005=AC1..AC3`; `REQ-006=AC4`; `REQ-032=AC6`
**Outcome:** S0 es un recorrido frontend→backend→Postgres integrado, durable y
sin agentes.

## What to build

- Registrar plugins/routes/contracts de PKG-020/021/022.
- Conectar real `HumanSessionAuthorizer`.
- Conectar project mutations al app event transaction helper.
- Completar navegación auth→projects→intent.
- Playwright S0 y restart test Compose.
- Actualizar schema budget: 4 tablas application (`human_sessions`,
  `app_events`, `projects`, `intent_versions`) + metadata platform reportada.

Este package no agrega features ni tablas.

## Write scope

- backend/frontend composition roots y route manifests;
- contract root exports;
- S0 E2E/fixtures;
- schema-budget receipt.

No modificar internals de packages previos salvo bug reproducible bloqueante;
en ese caso emitir follow-up al owner.

## Acceptance criteria

- `PKG-029-AC1`: fresh clone→Compose→bootstrap→create project funciona.
- `PKG-029-AC2`: restart frontend/backend/Postgres conserva intent/session.
- `PKG-029-AC3`: concurrent amend produce un 409 y recovery usable.
- `PKG-029-AC4`: SSE reconnect no pierde/duplica ProjectCreated/IntentAmended.
- `PKG-029-AC5`: ninguna ruta S0 funciona sin human session salvo health.
- `PKG-029-AC6`: CLI/DB manual no aparece en test o docs.
- `PKG-029-AC7`: verify y schema budget pasan.

## Stop conditions

- Requiere cambiar contrato normativo.
- Un package previo no entrega plugin autocontenido.
- El restart test depende de timing no determinista.

## Completion receipt additions

Video/screenshot opcional, Playwright trace, restart command/output, tabla de
routes y schema count.
