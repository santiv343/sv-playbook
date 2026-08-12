# PKG-020 — Local human session

**Type:** AFK

**Blocked by:** PKG-010

**Coverage source:** `REQ-004=AC1..AC6`
**Outcome:** una persona canjea una vez el bootstrap token y opera mediante
session cookie durable/revocable.

## What to build

- Tabla `human_sessions` (migration prefix `010`).
- Bootstrap token generado/configurado fuera de logs, persistido sólo hasheado.
- `POST /api/auth/bootstrap`, `GET /api/auth/session`,
  `POST /api/auth/logout`.
- HttpOnly + SameSite=Strict; Secure según environment.
- Origin validation en mutaciones.
- Expiry/revocation; ningún endpoint devuelve token/cookie.
- Feature frontend de bootstrap/session-expired/logout.
- Plugin exportable de auth; no registrar routes globales.

Single-user no significa sesión eterna ni auth opcional.

## Write scope

- `apps/backend/src/modules/identity/`;
- `apps/frontend/src/features/auth/`;
- `packages/contracts/src/auth/`;
- migration `010_*`;
- tests de identity/auth.

No editar composition roots.

## Acceptance criteria

- `PKG-020-AC1`: token correcto crea exactamente una session y se invalida.
- `PKG-020-AC2`: replay, token incorrecto o log leakage fallan.
- `PKG-020-AC3`: cookie ausente/expirada/revocada devuelve 401.
- `PKG-020-AC4`: Origin inválido bloquea mutación.
- `PKG-020-AC5`: logout revoca y frontend vuelve a bootstrap.
- `PKG-020-AC6`: restart backend conserva session válida.

## Stop conditions

- Requiere accounts/passwords/OAuth.
- El agent harness puede leer human session secret.
- Hay que editar una ruta global antes de PKG-029.

## Completion receipt additions

Cookie attributes por environment, hash mechanism, migration y threat cases
probados.
