# Orchestrator handoff — sv-playbook target v2

Documento operativo para retomar la orquestación en frío (otro agente, otra
sesión, sin contexto de chat). Se actualiza después de cada wave integrada.
Autoridad normativa: `implementation-contract.md`, `PACKAGE-GUIDE.md`,
`plan-manifest.json` (grafo), `STATUS.md` (estado mutable). Este documento NO
reemplaza a esos; sólo registra el estado operativo de la orquestación.

## Estado al 2026-07-26 (RELEVO — post wave 13 integrada, wave 14 lista)

**Último HEAD de `target-v2/integration`:** ver `git log --oneline -1` (post
wave 13). **20/30 packages integrados.** S1 y S2 cerrados. PKG-302 `ready`.
Ver STATUS.md para el dato vivo.

### CÓMO RETOMAR EN FRÍO (cold start — leer esto primero)

1. Leer `STATUS.md` + `plan-manifest.json` para el grafo vivo.
2. Confirmar Docker Desktop corriendo (`docker desktop start` si no). Postgres
   para tests: container dedicado por paquete (`postgres:16-alpine`,
   `POSTGRES_PASSWORD=svp`, `POSTGRES_USER=svp`, `POSTGRES_DB=svp_test`, puerto
   libre), destruir al terminar (`docker rm -f`). `SVP_TEST_DATABASE_URL`
   apuntando a ese container.
3. Confirmar `opencode` en PATH (~/.opencode/bin/opencode v1.18.5).
4. Worktrees: `.worktrees/target-v2/integration` (rama
   `target-v2/integration`) es el punto de trabajo. Los worktrees de packages
   integrados (pkg-000 a pkg-202) quedaron en disco — no estorban; borrar al
   cierre.
5. Para cada wave: crear worktree → marcar `active` en STATUS (commit en
   integration) → dispatch implementador (svp-implementer, worktree propio,
   brief autocontenido con la lectura obligatoria + ACs + write scope + seams
   autorizados) → review independiente (svp-reviewer, read-only, agente
   DISTINTO) → changes-requested vuelve al MISMO implementador (resume) →
   re-review (mismo reviewer) → rebase onto integration, verify verde con PG
   real ANTES del merge --ff-only → merge → actualizar STATUS (integrated +
   result SHA post-rebase, marcar `ready` a los descendientes desbloqueados) →
   commit → `generate-plan.mjs --check` verde → actualizar este handoff.
6. Slices gates (PKG-029 S0, PKG-109 S1, PKG-209 S2, PKG-309 S3, PKG-409 S4)
   son integration packages (dueños de composition roots, route tables
   globales, schema budget, E2E). Los feature packages EXPORTAN factories; NO
   tocan composition roots. Sólo el integration package del slice las registra.
7. Seams que SIEMPRE conflictúan en rebases paralelos (resolver por UNIÓN,
   nunca elegir un lado): `packages/contracts/package.json` (subpath exports,
   orden alfabético), `packages/contracts/src/index.ts` (re-exports),
   `apps/backend/src/app.ts` + `app.test.ts` + `app.composition.test.ts`,
   `apps/frontend/src/app/AppRoutes.tsx`, `connection.ts` (DatabaseSchema),
   `schema-budget.integration.test.ts`, tests de cleanup TRUNCATE.
8. `npm run verify` corre formateo + lint + typecheck + test + build. Tests con
   `SVP_TEST_DATABASE_URL` apuntando a PG real.
9. No modificar `STATUS.md` fuera del integrador. No modificar composition
   roots fuera del integration package. No forzar, no inventar evidencia, no
   ensanchar scope. Stop condition con evidencia = resultado correcto.

### Wave 6 — INTEGRADA (PKG-103 + PKG-104, paralelo)

- **PKG-103** `8e44fbb` (post-rebase): `AgentExecutionPort` + fake/OpenCode
  adapters, effect `agent-turn-v1` en el registry de PKG-101. Binario
  `opencode` v1.18.5 presente — live fixture corre gated a su presencia; fake
  contract suite obligatoria. Sin tabla nueva, sin workspace/Git. **Review
  independiente** encontró un bug blocking de AC4 (cross-domain, PRINCIPLE-016):
  `invoke()` computed el effectKey desde `stepId` (UUID) mientras `probe()` leía
  el `effect_key` stored (stepSeq-based) → probe siempre `not-started` →
  turno duplicado tras crash. Fix: invoke usa `invocation.effectKey` (seam
  aditivo `effectKey?: string` en `EffectInvocation` + call site en
  `job-engine.ts`), single-source `computeAgentTurnEffectKey`, test real-path.
  AC3 (cancel) honestamente scoped: AbortController en Windows es residual
  declarado (no process-group kill). 290/290 backend con PG, 0 skipped. El
  seam `effectKey` aterrizó aquí (no en PKG-104) — es el landing del follow-up
  de PKG-101. Aprobado en re-review ronda 2.
- **PKG-104** `251cbc0` (post-rebase): `/mcp` Streamable HTTP derivado del
  MISMO `OperationRegistry` (describeAll); capability firmada (jose HS256)
  stateless; revocación LIVE vía `executeOperation` (grant-invalid → JSON-RPC
  tool error, HTTP 200; sólo JWT/transport → HTTP 403); sin tabla de tokens;
  gate AC6 per-import (negative case). Review independiente: APPROVED con
  observaciones; el orquestador escaló dos a changes-requested por ser gaps
  de contrato explícito: (1) test de igualdad estructural cross-transport
  AC1/§10 (no sólo IDs — authority/schema/policy), (2) gate AC6 per-import
  (cierra la clase de falso-negativo). Ambos fixeados. Aprobado ronda 2.
- **Integración:** rebases limpios. El único seam compartido fue
  `packages/contracts/package.json` (subpaths `./agent-execution` +
  `./mcp`); git auto-mergió las inserciones distintas (unión alfabética,
  sin pérdida). Ningún package tocó composition roots, connection.ts,
  schema-budget ni migrator (sin tablas nuevas en la wave). Verify verde
  con PG real en ambos SHAs rebasados antes de cada `merge --ff-only`.

### Wave 7 — INTEGRADA (PKG-109, S1 gate)

- **PKG-109** `340f245` (post-rebase): integration package del slice S1.
  Compone: registra `createConversationsPlugin`, plugin MCP `/mcp` (comparte
  el MISMO registry/service que HTTP), effect `agent-turn-v1` (OpenCode) en el
  EffectRegistry único (junto a `noop-v1`); worker loop único preservado
  (gate PKG-101-AC7 verde). `human-interface` role/config + context compiler
  (sha256 real del pack project+intent+authority+conversation) +
  `sendHumanInterfaceTurn` (orquesta ports existentes: append → compile →
  grant → mint capability → createJob). Frontend: rutas de conversaciones +
  thread↔jobs↔proposals. Schema budget 12 tablas. **Review independiente**
  found 2 blocking: (a) bug cross-domain PRINCIPLE-016 — el contextDigest
  real se computaba pero el `opencode-adapter` lo hardcodeaba
  (`"pending-digest"`) → fix: adapter stores `spec.contextDigest` keyed por
  effectKey, lo usa en `observe()` (cierra el residual declarado por PKG-103);
  (b) HJ-009 — sin E2E live: ningún test spawnaba el binario real
  (`sendHumanInterfaceTurn` probado sólo con fakes, AC5 "structurally
  guaranteed") → fix: fixture live que spawnea el binario `opencode` real
  (start/cancel/observe/probe) + integration test del pipeline completo con
  PG real + restart recovery. Residual honesto: la model-inference
  round-trip requiere provider auth (no configurado); el lifecycle del
  binario live está VERIFIED. AC7 gate allowlist confirmado legítimo (texto
  normativo del role, no gate-weakening). Aprobado re-review ronda 2.
- **Integración:** rebase limpio (integration sólo avanzó STATUS.md).
  Verify verde con PG real en el SHA rebasado, incluyendo el fixture
  live-OpenCode (binario presente). **S1 cerrado.**

### Wave 8 — INTEGRADA (PKG-200)

- **PKG-200** `8f2f362` (post-rebase): tabla `artifacts` (migration `060`,
  budget 13), artifact immutable (trigger + no UPDATE), `planning-cycle-v1`
  (stages `intent-snapshot|planned|refuted|decided`), stale-on-intent-amend,
  digest single-source (`json-canonicalize` cross-test contracts↔backend).
  **Review independiente** found 3 (escalados por el orquestador): (1) AC4 —
  stage vocab sólo validado en app, no DB CHECK → amend migration 060
  (`CHECK ... value->>'stage' IN (...)`, negative test); (2) PRINCIPLE-011 —
  contracts re-implementaba canonicalization → unificado a json-canonicalize +
  cross-equivalence; (3) PRINCIPLE-002 — sin RED evidence → añadido. Aprobado
  ronda 2. Rebase limpio; verify verde con PG.

### Wave 9 — INTEGRADA (PKG-201 planner + PKG-202 refuter, paralelo)

- **PKG-201** `b23839c` (post-rebase): role `planner`, `requestPlanning`
  delegable (factory, PKG-209 registra), agent-turn → structured planning
  output → runtime valida → artifact `planned` idempotente. **Review
  independiente** (primer dispatch del reviewer devolvió vacío —
  re-despachado): CHANGES-REQUESTED — (1) **receipt faltante** (no existía);
  (2) PRINCIPLE-011 `PLANNER_ROLE_CONTRACT` duplicado → import de contracts;
  (3) **AC3 no-duplicate sólo probado con fakes, sin mecanismo real** →
  idempotencia service-level + PG integration test (RED→GREEN); (4) sin RED
  evidence → añadido. Aprobado ronda 2.
- **PKG-202** `4ab4094` (post-rebase): role `refuter` (session/attempt
  INDEPENDIENTE), `requestRefutation` delegable, structured findings →
  artifact `refuted` (preserva plan). APPROVED ronda 1. Follow-ups no
  blocking para PKG-209: (a) identity guard deriva del input, no del
  capability — hardening requiere `principal` en `OperationExecutorContext`
  (PKG-100); (b) sin PG integration test (la composición PKG-200 immutability
  + handler unit cubre AC2/AC5); (c) severity levels duplicados inline
  (PRINCIPLE-011 menor). Reviewer barrel export `OperationExecutorContext`
  confirmado aditivo.
- **Integración:** seam compartido `contracts/package.json` (subpaths
  `./planning/planner` + `./planning/refuter`); conflicto resuelto por UNIÓN
  (alfabética), rebase --continue con `GIT_EDITOR=true` (nano no interactivo
  en este entorno). Verify verde con PG en ambos. AC3 de PKG-201 corrió con PG.

### Wave 10 — INTEGRADA (PKG-203)

- **PKG-203** `b818fbe`: 3 HumanProposal (`accept/reject/amend-plan-v1`),
  tablas `sprints`/`tasks`/`task_dependencies` (migration `070`, manifest
  §6 #14-16), `materializeSprintAndTasks` idempotente en `decided_artifact_id`
  (check-then-insert; unique constraint respalda incluso ante escritura
  cruda). `accept-plan-v1` crea el artifact `decided` y materializa en la
  MISMA transacción de confirmación (mismo patrón que
  `project-operation-handlers.ts`, verificado línea a línea por el reviewer).
  AC4 (ciclos) es Kahn topológico real, no un shortcut. **Review
  independiente: APPROVED ronda 1**, sin CHANGES-REQUESTED. Un Minor no
  bloqueante para PKG-209: `materializeSprintAndTasks` no maneja
  explícitamente una unique-violation por llamada concurrente (todavía no
  existe un caller concurrente real — PKG-203 no está montado en HTTP).
  Verify verde con PG real: backend 450/451 (el único fallo es el snapshot
  de `schema-budget.integration.test.ts`, actualización explícitamente
  asignada al integration package del slice por `PACKAGE-GUIDE.md`, no una
  regresión — confirmado leyendo la cláusula), frontend 166/166, contracts
  181/181. Rebase no fue necesario (integration no se había movido). Residuo
  documentado en el receipt: gap de datos `observableAcceptance` en PKG-201
  (no en scope de PKG-203) y sugerencia de extender
  `OperationExecutionOutcome` con variante `invalid-input` para PKG-209.

### Wave 11 — INTEGRADA (PKG-209, S2 gate)

- **PKG-209** `93d53bc` (2 commits: composición inicial `72d5ba1` +
  cierre de gaps `93d53bc`): registró artifacts/planner/refuter/decision/
  tasks en `app.ts`/`AppRoutes.tsx`, wiring de operaciones contra el
  `OperationRegistry`/`AuthorityService` compartido, schema budget 13→16.
  **Primera pasada del implementador: DONE_WITH_CONCERNS** (faltaban 3 ACs
  explícitos del package: matriz de restart AC5, prueba E2E de staleness
  AC6, fixture Playwright S2) — el orquestador lo detectó, reforzó
  principios del propio playbook (PRINCIPLE-002 RED genuino, HJ-009 no
  reclamar VERIFIED sin evidencia real, HJ-016 asumir reviewer adversarial,
  PRINCIPLE-011 reusar no reimplementar) y lo devolvió al MISMO
  implementador. Segunda pasada cerró los 3 gaps con evidencia RED→GREEN
  real y de paso encontró/arregló 3 bugs genuinos: defecto de array
  literal en `postgres-artifacts-repository.ts` (latente desde PKG-200),
  falta de guard de idempotencia en `accept-plan-v1`, y un schema de
  findings del refuter nunca reconciliado entre `contracts/artifacts` y el
  refuter real (validación de artifacts `refuted` reales siempre fallaba —
  fix: `findingSchema` importa `refuterFindingSchema`, single source).
  **Review independiente: APPROVED ronda 1** (sobre la versión ya
  corregida) — re-ejecutó todo por su cuenta: matriz de restart (3/3),
  AC6 (1/1), suite completa (460+166+181), y corrió el Playwright S2 él
  mismo con browser real (no confió en el receipt). Confirmó que "restart"
  = instancia in-process fresca contra la misma Postgres durable (mismo
  convenio que PKG-101/PKG-109, verificado citando su propio test), no
  kill de proceso literal — declarado honestamente así, no inflado.
  Residual documentado: `reject-plan-v1`/`amend-plan-v1` no tienen el
  mismo guard de idempotencia que `accept-plan-v1` (sin caller concurrente
  real todavía); Docker Compose E2E no re-verificado (fixture corre vía
  `tsx`, `packages/contracts` como TS source falla resolución ESM bajo
  `node` plano en la imagen — follow-up).
- **Integración:** sin rebase (integration no se había movido). Verify
  verde con PG real: backend 460/460, frontend 166/166, contracts
  181/181, `generate-plan.mjs --check` verde. **S2 cerrado.**

### Lecciones de integración (waves 2 y 5)

Al integrar packages paralelos, el segundo/tercer rebase SIEMPRE conflictúa
en estos seams (resolver por UNIÓN, nunca elegir un lado):
`packages/contracts/package.json` (subpath exports, orden alfabético),
`packages/contracts/src/index.ts` (re-exports — OJO: en wave 5 la unión
perdió el export de `conversations` y hubo que restaurarlo con un commit de
integración; verificar los re-exports después de cada unión),
`apps/backend/src/app.ts` + `app.test.ts` + `app.composition.test.ts`
(AppModules/buildAppModules/plugin registration + fakes),
`apps/frontend/src/app/AppRoutes.tsx` (imports + rutas),
`apps/backend/src/platform/postgres/connection.ts` (DatabaseSchema),
`schema-budget.integration.test.ts` (snapshot de tablas, orden alfabético),
tests de cleanup TRUNCATE de projects (ahora incluye tablas authority +
CASCADE por conversations).
Después de cada rebase: verify verde con PG real ANTES del merge --ff-only.
Reviews: implementador y revisor son agentes distintos; changes-requested →
mismo implementador (mismo scope) → re-review (mismo revisor).

### Cola de waves restante

- ~~Wave 6: PKG-103 + PKG-104~~ (INTEGRADA). ~~Wave 7: PKG-109 S1 gate~~ (INTEGRADA, S1 CERRADO).
  ~~Wave 8: PKG-200~~ (INTEGRADA). ~~Wave 9: PKG-201 + PKG-202~~ (INTEGRADA).
  ~~Wave 10: PKG-203~~ (INTEGRADA). ~~Wave 11: PKG-209 S2 gate~~ (INTEGRADA, S2 CERRADO).
  ~~Wave 12: PKG-300 + PKG-304~~ (INTEGRADA). ~~Wave 13: PKG-301~~ (INTEGRADA).
- **Wave 14: PKG-302** (blocker: PKG-301 ✓) — LISTA PARA DESPACHAR.
  Wave 15: PKG-303.
  Wave 16: PKG-309 (S3 HITL gate — complexity gate + dogfood;
  NO continuar si falla el gate de complejidad).
- Wave 17: PKG-400, 401, 402, 403, 405 (paralelo). Wave 18: PKG-404.
  Wave 19: PKG-409 (S4 final HITL).
- **D94** (semántica scheduler/tasks): OBLIGATORIO desde PKG-203 — contrato
  §15/§17. `position` autoritativa, selección por orden total, un delivery
  activo. Task statuses: `planned | ready | paused | running | review |
  integrating | integrated | completed | blocked | cancelled | abandoned`.
  Sprint status: `proposed | active | awaiting-acceptance | accepted |
  changes-requested | cancelled`.
- PKG-209 (S2 gate) es el integration package del slice S2: composition roots,
  route tables S2, schema budget acumulado (13 → ¿14? con las 3 tablas de
  PKG-203), E2E del slice. Bloqueadores: 200, 201, 202, 203.

### Pendientes humanos conocidos

- **D95** (propuesta documentada abajo): anonimato de `/api/health/ready`.
- Al final: push de `target-v2/integration` + PR final (o integración por la
  política normal del repo). PR #209 (docs branch) sigue abierta aparte.
- Verificar al cierre: E2E completo del ciclo de producto, backup/restore
  rehearsal (PKG-403), gate de complejidad final, sin worktrees sucios.

## Historial (post waves 4-5)

| PKG-100 | `5382bb1` | Authority registry + grants + human proposals. Aprobado ronda 1 (cadena de confirmación resistió 5 vectores de falsación). |
| PKG-101 | `4d7c419` | Job engine + effect registry + worker loop único. Aprobado ronda 1. Follow-ups: ventana doble-invoke con worker vivo-particionado; `EffectInvocation` sin effectKey/stepSeq en invoke (para PKG-104); gate AC7 es string-matching. |
| PKG-102 | `87f2913`+fix | Conversations. Aprobado ronda 1 (positions gapless sobrevivió falsación). En la integración se perdió el export root de `conversations` en la unión del rebase → restaurado con commit `integration: restore conversations root export`. |

Integración wave 5: conflictos por unión resueltos en contracts package.json/index, app.ts + sus 2 tests, AppRoutes, connection.ts (DatabaseSchema), schema-budget snapshot, TRUNCATE del test de projects (ahora `... CASCADE` con tablas authority). Verify verde post-rebase en los 3 con PG real.

| PKG-103 | `8e44fbb` | OpenCode agent-turn effect. CHANGES-REQUESTED ronda 1 (bug AC4 cross-domain: invoke vs probe effectKey). Fix: seam `effectKey` aditivo + single-source key + test real-path. Aprobado ronda 2. |
| PKG-104 | `251cbc0` | MCP Streamable HTTP + signed capabilities. APPROVED ronda 1 con observaciones; orquestador escaló 2 (AC1 estructural §10, AC6 gate per-import) → fixeados. Aprobado ronda 2. |

Integración wave 6: rebases limpios; seam compartido sólo `contracts/package.json` (git auto-mergeó las dos subpaths distintas, unión alfabética sin pérdida). Sin tablas nuevas en la wave → sin tocar connection.ts/schema-budget/migrator. Verify verde con PG real en ambos SHAs rebasados.

| PKG-109 | `340f245` | S1 gate — composition roots, human-interface role/context compiler/sendHumanInterfaceTurn, live-OpenCode E2E, schema budget 12 tablas. CHANGES-REQUESTED (contextDigest adapter bug cross-domain + sin live E2E). Fix: adapter store spec.contextDigest; live fixture spawn binario real; AC1/AC5 integración live. Aprobado ronda 2. **S1 cerrado.** |
| PKG-200 | `8f2f362` | Artifacts table (migration 060, budget 13) + planning-cycle-v1. CHANGES-REQUESTED (AC4 stage no DB CHECK, PRINCIPLE-011 digest divergente, sin RED evidence). Fix: amend migration CHECK + json-canonicalize unificado + RED. Aprobado ronda 2. |
| PKG-201 | `b23839c` | Planner. CHANGES-REQUESTED (receipt missing, PRINCIPLE-011 dup role contract, AC3 no-duplicate sin mecanismo real ni PG test, sin RED). Fix: receipt + import de contracts + idempotencia service-level + PG integration test RED→GREEN. Aprobado ronda 2. |
| PKG-202 | `4ab4094` | Refuter. APPROVED ronda 1. Follow-ups a PKG-209: identity guard hardening, PG integration, severity dedup. |

Integración waves 7-9: conflictos por unión resueltos en contracts/package.json (subpaths ./planning/planner + ./planning/refuter; GIT_EDITOR=true para evitar nano interactivo). Verify verde con PG real en los 3 SHAs rebasados. 15/30 packages integrados. S1 cerrado.

| PKG-203 | `b818fbe` | Plan decision + task materialization. APPROVED ronda 1. Kahn topológico real para AC4; materialización idempotente en `decided_artifact_id` verificada con PG real (segunda llamada no inserta, constraint UNIQUE respalda incluso escritura cruda); accept-plan-v1 materializa en la MISMA transacción de confirmación. Minor no bloqueante a PKG-209: concurrent-caller unique-violation sin manejo explícito (sin caller concurrente real todavía). |

Integración wave 10: sin rebase (integration no se había movido desde wave 9). Verify verde con PG real: 450/451 backend (1 fallo esperado — snapshot de schema-budget, asignado a PKG-209 por PACKAGE-GUIDE), 166/166 frontend, 181/181 contracts. 16/30 packages integrados. PKG-209 (S2 gate) `ready`.

| PKG-209 | `93d53bc` | S2 gate. Primera pasada DONE_WITH_CONCERNS (faltaban AC5/AC6/E2E) → devuelto al mismo implementador con refuerzo explícito de principios del playbook → segunda pasada cerró los 3 gaps y arregló 3 bugs reales (array literal Postgres, idempotencia accept-plan-v1, schema de findings del refuter nunca reconciliado). APPROVED ronda 1 (sobre la versión corregida) — reviewer re-ejecutó restart matrix, AC6, suite completa y Playwright E2E él mismo con browser real. Schema budget 13→16. **S2 cerrado.** |

Integración wave 11: sin rebase. Verify verde con PG real: 460/460 backend, 166/166 frontend, 181/181 contracts. 17/30 packages integrados. PKG-300/PKG-304 `ready` en paralelo.

| PKG-304 | `276bc86` | Delivery timeline read models + UI. **3 rondas de review** — ronda 1 CHANGES-REQUESTED (enum de integration-outcome inventado en vez del canónico del contrato §7, violación PRINCIPLE-011, 2/6 fixtures faltantes); ronda 2 CHANGES-REQUESTED (el fix quedó sólo en el contrato — el componente nunca leía `outcome`, así que `ambiguous` seguía renderizando el check verde de éxito, violación real de AC3); ronda 3 APPROVED — branch de render ahora chequea `outcome` ANTES que `status`, estructuralmente imposible que ambiguous/target-moved/rejected lleguen al branch de éxito. Escrito en Haiku; ningún round-trip fue por falta de ejecución, todos por gaps reales de cobertura semántica. |
| PKG-300 | `02c9dd0` | Task delivery, git worktree, CAS scheduler, escape detection. **Primer intento (Haiku) se descarriló** — invocó su propio flujo de "writing-plans" y no escribió ni commiteó nada al repo; redespachado en Sonnet. APPROVED CON OBSERVACIONES ronda 1: CAS real (`UPDATE` condicional atómico, no read-then-write), escape detection real (normalización de paths contra un root virtual, no un `startsWith` superficial), ambos con RED genuino contra la versión ingenua. Residual aceptado no bloqueante: `startTaskDelivery` no comparte transacción con la creación del job (fuera de write scope — `modules/jobs/` no tocado); es código muerto hoy (sin wiring a composition root todavía) así que no es alcanzable en producción. **Condición explícita para PKG-309: no cablear `startTaskDelivery` en vivo hasta que exista compensación para ese caso.** |

Integración wave 12: PKG-304 mergeado primero (sin rebase); PKG-300 rebaseado sobre integration (conflicto esperado en `contracts/package.json`, resuelto por unión alfabética de subpaths `./delivery`, `./delivery/workspaces`, `./delivery/implementer`). Verify verde con PG real en ambos: backend 504/504 (incluye las 44 tests de delivery), frontend 191/191, contracts 184/184. 19/30 packages integrados. PKG-301 `ready`.

| PKG-301 | `580bb5b` | Candidate inmutable + VerificationPort. APPROVED CON OBSERVACIONES ronda 1. Diseño notable: el commit de git y el subprocess de verify corren ANTES de cualquier escritura en DB, así la tabla `candidates` es puramente append-only (trigger real `BEFORE UPDATE OR DELETE RAISE EXCEPTION`, mismo mecanismo que `artifacts` de PKG-200) y el INSERT + transición CAS de la task ocurren en UNA sola transacción — sin estado "pending-verify" de dos fases. Reusa `decideRetryOrBlock` y `write-scope-checker`/`git-write-set` de PKG-300 sin reimplementar (PRINCIPLE-011). **Residual aceptado, no bloqueante** (mismo patrón que la Deviation 2 de PKG-300): si el proceso crashea entre el commit de git y el insert en DB, queda un commit huérfano en el worktree y la task se queda atascada en `running` — no viola inmutabilidad ni atomicidad (nada se observa a medias), requiere un sweep de reconciliación genérico, no mecanismo por-paquete. Único gap real encontrado: el receipt no mencionaba este escenario explícitamente (nota de completitud, no de corrección — agregada acá en el handoff en vez de otra ronda de dispatch).

Integración wave 13: sin rebase. Verify verde con PG real: backend 519/519, frontend 191/191, contracts 184/184. 20/30 packages integrados. PKG-302 `ready`.

### En curso (post wave 13)

- **Wave 14 = PKG-302 (independent review, blocker: PKG-301 ✓)** — LISTA
  PARA DESPACHAR. Ver `PKG-302-independent-review.md`.
- Después wave 15: PKG-303 (integration/completion, blocker: PKG-302).
- **D94 scheduler/tasks** sigue OBLIGATORIO: contrato §15/§17, ya aplicado en PKG-203/PKG-209/PKG-300/PKG-301.
- **Recordatorio acumulado para PKG-309**: no wiring en vivo de
  `startTaskDelivery` sin compensación de job huérfano (PKG-300); el mismo
  tipo de gap (crash entre efecto externo y escritura DB) ahora también
  existe en la creación de candidates (PKG-301) — ambos apuntan a la MISMA
  necesidad genérica de un sweep de reconciliación, no a dos mecanismos
  separados.
- **Recordatorio para PKG-309** (no antes): la condición de PKG-300 sobre
  `startTaskDelivery` arriba — no wiring en vivo sin compensación de job
  huérfano.

## Estado anterior (post wave 4 — S0 COMPLETO)

S0 (Slice 0) cerrado: recorrido frontend→backend→Postgres integrado, durable,
sin agentes, con Playwright E2E verde. Slice gates: S0 ✅ (PKG-029).

| PKG-029 | `16ba2be` | S0 gate. Aprobado ronda 1. Phantom deps regularizadas, casts eliminados, cookie parser único, schema budget mecanizado (parseado del contrato §6). E2E Playwright queda como `test:e2e` separado de `verify` (requiere Docker+browser). |

### Propuesta D95 (documentada, NO aplicada — pendiente decisión humana)

**Tensión:** contrato §5 dice "Sólo liveness es anónima", pero
`/api/health/ready` es anónimo desde PKG-010 y la healthcheck de Docker lo
requiere (no puede portar sesión). Los ACs normativos de PKG-029 (AC5:
"salvo health", misma autoridad D90–D94) sancionan la excepción.
**Recomendación:** enmendar §5 a "Sólo los endpoints de health
(liveness/readiness) son anónimos; readiness expone sólo labels ok/failed".
**Alternativas:** (a) mover healthcheck a `/live` (pierde gating por
migraciones); (b) exigir sesión en `ready` (rompe Compose healthcheck).
**Estado:** se continúa con la interpretación de los ACs (health anónimo);
la enmienda formal del contrato queda para el humano en el próximo
checkpoint HITL (PKG-309) o antes si quiere decidirla.

### En curso / siguiente (post wave 4)

- **Wave 5 = PKG-100 (authority registry) + PKG-101 (job engine) + PKG-102
  (conversations) en PARALELO** (blocker común: PKG-029, scopes disjuntos).
  **Worktrees YA creados** (base `c21418e`): `.worktrees/target-v2/pkg-100`
  (rama `target-v2/pkg-100-authority`), `pkg-101` (`target-v2/pkg-101-jobs`),
  `pkg-102` (`target-v2/pkg-102-conversations`). Los briefs de dispatch
  están escritos en el historial de la sesión anterior; si se retoma en
  frío, reconstruirlos desde cada PKG + PACKAGE-GUIDE + este patrón:
  lectura obligatoria (AGENTS.md, contract, PACKAGE-GUIDE, su PKG, manifest,
  receipts de blockers), write scope estricto del PKG, TDD RED→GREEN con
  evidencia literal, receipt en `receipts/PKG-xxx.md`, snapshot de
  `migrator.test.ts` y subpath de contracts = desviaciones precedentes
  aceptadas (cambios mínimos y aditivos, el integrador resuelve la unión),
  prohibido STATUS.md/composition roots/root manifests/CI.
  Primer intento de dispatch: 403 cuota del provider agotada. Reintentar.
- Después wave 6: PKG-103 (blockers 101+102), PKG-104 (blockers 100+101).
  Wave 7: PKG-109 (S1 gate).

<details><summary>Estados anteriores (post waves 2-3)</summary>

(Entradas anteriores archivadas abajo. Waves 3-4 integraron PKG-021 y PKG-029 — ver tabla.)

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

<details><summary>Historia waves 2-3</summary>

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
