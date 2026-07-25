# Orchestrator handoff — sv-playbook target v2

Documento operativo para retomar la orquestación en frío (otro agente, otra
sesión, sin contexto de chat). Se actualiza después de cada wave integrada.
Autoridad normativa: `implementation-contract.md`, `PACKAGE-GUIDE.md`,
`plan-manifest.json` (grafo), `STATUS.md` (estado mutable). Este documento NO
reemplaza a esos; sólo registra el estado operativo de la orquestación.

## Estado al 2026-07-25 (post wave 3)

(Entrada anterior: post wave 2. Wave 3 integró PKG-021 — ver tabla.)

| PKG-021 | `ab81927` | Project/intent. Aprobado ronda 1. Observaciones menores: puntero active reversible por SQL directo (monotonía no mecanizada); NUL byte en intent → 500 no tipado en vez de 422. Candidatas a hardening en PKG-029 o posterior. |

### En curso / siguiente (actualizado post wave 3)

- **Wave 4 = PKG-029 (S0 acceptance gate)**, `ready`. Es el integration
  package del slice S0: dueño de composition roots, route tables globales,
  schema budget y E2E del slice. Debe: registrar plugins auth/events/projects,
  wiring `SVP_BOOTSTRAP_TOKEN`/`secureCookies`/`allowedOrigins`/`sessionTtlMs`,
  extender `DatabaseSchema` (elimina casts `asIdentityDb`/`asEventDatabase`/
  `asProjectsDatabase`), regularizar phantom deps (root manifests), eliminar
  el cookie-parsing duplicado del plugin projects (condición de aceptación
  dejada por el review de PKG-021), auth de ready/config endpoints.
- Después: wave 5 = PKG-100, PKG-101, PKG-102 en paralelo (blocker: PKG-029).

<details><summary>Estado anterior (post wave 2)</summary>

- Repo: `C:/Users/santi/Desktop/projects/sv-playbook` (checkout principal en
  rama `docs/arch-simplification-audit-2026-07-23`, PR #209 OPEN — no tocarla
  ni mergearla; el spec baseline quedó commiteado ahí como `a32320a`).
- **Rama de integración:** `target-v2/integration`, HEAD actual: ver
  `git log --oneline -1` en `.worktrees/target-v2/integration`.
- **Worktree de integración:** `.worktrees/target-v2/integration`.
- Baseline spec: `a32320a`. Commits coreografía: `85c454d`, `0a9a5c4`,
  `a015606`, `89bdde7`, `6b6a4d8` (y el de este handoff).

### Packages integrados (ver STATUS.md para el dato vivo)

| Package | Result SHA (pre-rebase) | Notas |
|---|---|---|
| PKG-000 | `386f1bf` | Reset atómico. 2 rondas de review. |
| PKG-010 | `c1c36a4` | Health foundation. 2 rondas (fixture no commiteado). |
| PKG-020 | `7285482` | Human session. Aprobado en ronda 1. |
| PKG-022 | `fa4963a` | Event stream. 2 rondas (SSE injection + lock). Rebase con conflictos resueltos por unión (contracts exports + migrator.test.ts snapshot). |

### En curso / siguiente

- **Wave 3 = PKG-021 (project-intent)**, `ready`. Worktree ya creado:
  `.worktrees/target-v2/pkg-021`, rama `target-v2/pkg-021-project-intent`,
  base `6b6a4d8`. El primer dispatch falló por cuota del provider (403);
  reintentar con el mismo brief (ver sección Protocolo).
- Después: wave 4 = PKG-029 (S0 acceptance gate) — sus blockers son
  PKG-020/021/022. Ojo: PKG-029 es el integration package del slice S0 (dueño
  de composition roots, route tables globales, schema budget, regularizar
  phantom deps declaradas por 010/020/022, registrar plugins auth/events/
  projects, wiring de `SVP_BOOTSTRAP_TOKEN`, `secureCookies`,
  `allowedOrigins`, `sessionTtlMs`, extender `DatabaseSchema`).

## Protocolo por wave (resumen operativo)

1. Confirmar blockers integrados en `STATUS.md` + `plan-manifest.json`.
2. `git worktree add -b target-v2/pkg-xxx-<slug> .worktrees/target-v2/pkg-xxx target-v2/integration`.
3. Marcar el package `active` en `STATUS.md` (commit coreografía en integration).
4. Dispatch implementador (subagent coder) con brief autocontenido: worktree,
   rama, base SHA, lectura obligatoria (AGENTS.md, contract, PACKAGE-GUIDE,
   su PKG, manifest, receipts de blockers), write scope, TDD RED→GREEN,
   ACs con evidencia literal, receipt en `receipts/PKG-xxx.md`, prohibido
   STATUS.md / composition roots / root manifests / CI.
5. Review independiente (subagent DISTINTO, read-only) que re-ejecuta los ACs
   con evidencia propia, verifica scope, TDD theater, PRINCIPLE-011/016.
6. `changes-requested` → vuelve al MISMO implementador (resume), mismo scope;
   luego re-review (mismo reviewer, resume).
7. Integración: si integration se movió, `git rebase target-v2/integration`
   en el worktree del package (resolver conflictos por unión cuando dos
   packages tocaron el mismo seam declarado), verify verde en el SHA
   rebasado con Postgres real, `git merge --ff-only`, actualizar `STATUS.md`
   (integrated + result SHA post-rebase + marcar `ready` a los descendientes
   desbloqueados), commit, `generate-plan.mjs --check` verde.
8. Actualizar este handoff.

## Entorno

- Windows + Git Bash. Docker Desktop corriendo (server 29.2.1, compose
  v5.0.2). Si el daemon está caído: `docker desktop start` y esperar.
- Postgres para tests: contenedor dedicado por sesión
  (`docker run -d --name <n> -e POSTGRES_PASSWORD=svp -e POSTGRES_USER=svp
  -e POSTGRES_DB=svp_test -p <puerto-libre>:5432 postgres:16-alpine`),
  destruir al terminar. Puerto de compose de PKG-010: 15432 (volumen
  `pkg-010_postgres-data`, conservado).
- Gates por package: `node docs/superpowers/plans/target-v2/generate-plan.mjs --check`
  + `npm run format:check && npm run lint && npm run typecheck && npm run test && npm run verify`
  (test con `SVP_TEST_DATABASE_URL` apuntando a PG real).

## Deuda acumulada declarada (para packages futuros)

- Phantom deps (`zod` en contracts, `@sv-playbook/contracts` en apps):
  regulariza PKG-029 (único que toca root manifests hasta ahí).
- `migrator.test.ts` snapshot de tablas: cada package con migration lo
  actualiza (desviación precedente aceptada); follow-up: derivarlo del schema
  manifest.
- Node 22.13–22.17 no ejecuta backend compilado (TS source imports de
  contracts); imagen pinea `node:24-alpine`. Follow-up: `engines >=22.18` o
  compilar contracts.
- 2 vulnerabilidades moderadas npm (`@modelcontextprotocol/sdk` →
  `@hono/node-server`) — follow-up de PKG-000.
- CI corre integration tests de PG en skip (sin service container) — la
  evidencia corre local contra PG real.
- `npm start` de backend apunta al placeholder `dist/index.js`; entrypoint
  real es `dist/main.js`.
- Password Postgres compose = default local committed (aceptado v1).
- Events: polling 500ms (LISTEN/NOTIFY diferido); `sequence` bigint→Number
  exacto hasta 2⁵³-1.
- `Max-Age` de cookie usa `Date.now()` directo en el plugin (PKG-029 puede
  alinear reloj inyectado).
- `CONTEXT.md` usa "Agent Gateway" como término de dominio; reconciliar con
  `AgentExecutionPort` cuando toque.

## Stop conditions activadas: ninguna hasta ahora.

</details>
