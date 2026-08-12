# PKG-000 — Atomic Target Reset

**Type:** AFK, destructive

**Blocked by:** none

**Coverage source:** `REQ-001=AC1..AC8`; `REQ-002=AC3..AC6`;
`REQ-032=AC1,AC2,AC6`; `REQ-037=AC9`
**Outcome:** el repo deja de contener la aplicación legacy y queda como
monorepo target mínimo instalable y verde.

## What to build

Realizar un único change set que combine sustracción y reemplazo de tooling.
No debe existir un commit integrado donde sólo se borre el sistema actual.

Preservar:

- `.git*`, `.editorconfig`, `LICENSE`, `.github/`;
- `docs/VISION.md`;
- `CONTEXT.md`;
- `content/principles.md`, `content/taste/human.md`;
- `docs/superpowers/specs/2026-07-23-arquitectura-simplificacion.md`;
- `docs/superpowers/specs/2026-07-23-mapa-flujo-app.md`;
- `docs/superpowers/specs/2026-07-24-refutacion-veredicto-arquitectura.md`;
- `docs/superpowers/specs/architecture-2026-07-23/`;
- `docs/superpowers/plans/target-v2/`;
- `AGENTS.md`/`CLAUDE.md` como mirrors regenerables.

Eliminar de HEAD:

- `src/`, `bin/`, `dist/`;
- CLI/serve/daemon/SQLite/gateway/promotion y todos sus tests;
- `content/cli.md`, `content/dispatch/`, roles prose legacy, generated legacy
  charters y documentación operacional superseded;
- scripts dependientes de SQLite/dist legacy;
- `opencode.json`, `playbook.config.json`;
- package dependencies/locks legacy;
- docs no normativos que describen operar la app legacy, salvo los tres
  documentos de evidencia allowlisted arriba.

No borrar worktrees, `.svp`, `.tmp`, provider config o archivos untracked del
usuario. Reportarlos; no forman parte del change set.

Crear:

```text
apps/backend/
apps/frontend/
packages/contracts/
config/instance.json
scripts/generate-instructions.mjs
```

Root usa npm workspaces y un solo `package-lock.json`; eliminar `pnpm-lock`.
Predeclarar las dependencias exactas del contrato para que packages paralelos
no editen manifests:

- Fastify/Zod/fastify-type-provider-zod/Pino;
- `pg`, Kysely, UUID, `jose`, json canonicalization;
- MCP SDK, AWS S3 SDK;
- React/ReactDOM/React Router/TanStack Query/Vite;
- TypeScript, ESLint, Vitest, Playwright y tipos.

Scaffold sólo debe exponer tests placeholder y scripts; no implementa dominio.
`generate-instructions` deriva mirrors de las fuentes committed sin DB/CLI.

## Write scope

Todo el repo tracked excepto `.git/`; ningún archivo untracked. Este es el
único package autorizado a reemplazar root manifests, locks, CI y eliminar
legacy masivamente.

## Acceptance criteria

- `PKG-000-AC1`: `rg` no encuentra imports/runtime entrypoints legacy.
- `PKG-000-AC2`: no existen `src`, `bin`, SQLite dependency, CLI bin,
  `serve`, daemon, packet, dispatch o promotion runtime.
- `PKG-000-AC3`: `npm ci` desde clone limpio completa.
- `PKG-000-AC4`: build/typecheck/lint/test/verify target completan.
- `PKG-000-AC5`: regenerar instructions produce diff cero.
- `PKG-000-AC6`: CI ejecuta sólo scripts target.
- `PKG-000-AC7`: docs normativos y evidencia allowlisted resuelven links.
- `PKG-000-AC8`: `git status --ignored` evidencia que no se borró estado
  untracked ajeno.
- `PKG-000-AC9`: instance config contiene una sola vez los defaults decididos
  y no contiene secrets.

## Stop conditions

- Cualquier autoridad normativa requerida sólo existe dentro de SQLite.
- El reset necesita conservar una runtime capability legacy.
- No puede dejar verify verde en el mismo result SHA.
- Un archivo untracked material tendría que borrarse o moverse.

## Completion receipt additions

Adjuntar manifest exacto `preserved/deleted/created`, dependency list final,
root scripts, CI receipt y lista de archivos untracked deliberadamente
intactos.
