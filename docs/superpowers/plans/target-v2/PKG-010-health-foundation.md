# PKG-010 — Compose/Postgres/backend/frontend health

**Type:** AFK

**Blocked by:** PKG-000

**Coverage source:** `REQ-003=AC1..AC6`; `REQ-037=AC7`
**Outcome:** `docker compose up` muestra una app mínima cuyo backend distingue
liveness/readiness y comprueba Postgres/migrations.

## What to build

- Compose `postgres` + `backend`; profile `frontend-dev`.
- Loader/schema de `config/instance.json`; startup valida y expone una vista
  read-only redactada.
- Kysely connection/migrator.
- `GET /api/health/live`: proceso vivo, sin dependencias.
- `GET /api/health/ready`: config válida, DB reachable, migrations current.
- Frontend health page que distingue live/ready/unavailable.
- Backend sirve el build frontend en modo producción local.
- Graceful shutdown cierra HTTP, worker placeholder y DB pool.

No crear tablas de aplicación. Metadata del migrator se reporta por separado
del schema budget.

## Write scope

- `docker-compose.yml`, Dockerfiles y `.dockerignore`;
- `apps/backend/src/platform/{config,http,postgres}/`;
- `apps/backend/src/app.ts`, `main.ts`;
- `apps/frontend/src/app/`, `features/health/`;
- `packages/contracts/src/health/`;
- tests propios y migration runner.

## Acceptance criteria

- `PKG-010-AC1`: live responde aun si Postgres está unavailable.
- `PKG-010-AC2`: ready falla con problem seguro ante DB caída o migration
  pendiente y pasa después de migrar.
- `PKG-010-AC3`: frontend muestra los tres estados sin convertir unavailable
  en healthy.
- `PKG-010-AC4`: restart Compose conserva Postgres y backend vuelve ready.
- `PKG-010-AC5`: shutdown no deja proceso/puerto abierto.
- `PKG-010-AC6`: Docker daemon ausente produce recovery hint documentado.
- `PKG-010-AC7`: config inválida bloquea readiness; defaults no están
  duplicados en módulos consumidores.

## Stop conditions

- Requiere una tabla de negocio.
- Requiere Redis/broker.
- Frontend necesita CORS en producción same-origin.

## Completion receipt additions

Puertos, environment schema, health response schemas, Compose commands y
evidencia de ready degraded/recovered.
