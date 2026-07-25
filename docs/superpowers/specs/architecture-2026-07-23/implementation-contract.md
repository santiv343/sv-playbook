# Contrato de implementación target

← [índice](README.md) · autoridad: D90–D94

Este documento fija las decisiones que todos los implementation packages
consumen. Un agente no puede cambiarlas dentro de una task. Si una
contradicción impide implementar, debe detenerse con evidencia y proponer D95;
no debe elegir otra arquitectura localmente.

## 0. Requisitos trazables

| ID | Requisito |
|---|---|
| `REQ-001` | Target Reset deja sólo el target, las autoridades y fixtures explícitamente preservados, con build/verify verde. |
| `REQ-002` | Un único workspace npm contiene backend, frontend y contratos TypeScript strict. |
| `REQ-003` | Postgres es el único Operational Store y Compose ofrece liveness/readiness reproducibles. |
| `REQ-004` | El human obtiene una sesión durable, revocable y segura desde un bootstrap token de un uso. |
| `REQ-005` | Project/intent es durable, versionado, append-only y se activa por CAS. |
| `REQ-006` | Los eventos de aplicación se reanudan por SSE con secuencia durable y `Last-Event-ID`. |
| `REQ-007` | El Operation Registry es la fuente única de schema, autoridad, transporte y recovery por operación. |
| `REQ-008` | DelegationGrant limita al agente sin permitir que human-interface impersonifique al human. |
| `REQ-009` | Toda acción `human-required` usa proposal tipada, confirmación del digest exacto y receipt. |
| `REQ-010` | Existe un solo job engine/worker con leases, attempts, eventos y recovery durable. |
| `REQ-011` | Cada efecto externo implementa prepare/invoke/probe/reconcile y bloquea si queda ambiguo. |
| `REQ-012` | Conversation y mensajes sobreviven reinicios y permiten reconstruir una provider session. |
| `REQ-013` | OpenCode ejecuta roles mediante `AgentExecutionPort` y produce receipts normalizados. |
| `REQ-014` | MCP y HTTP exponen las mismas operaciones y políticas desde el mismo registry. |
| `REQ-015` | Human-interface mantiene conversación real, propone comandos y nunca opera lifecycle/Git directamente. |
| `REQ-016` | Artifacts son inmutables, tipados, digested y ligados a producer, intent y lineage exactos. |
| `REQ-017` | Planner produce `planning-cycle-v1` válido desde intent aprobado. |
| `REQ-018` | Refuter usa attempt/session/context independiente y agrega findings sin perder el plan. |
| `REQ-019` | El human acepta, rechaza o enmienda el bundle exacto mediante la superficie web. |
| `REQ-020` | Un bundle aceptado materializa sprint/tasks de forma exacta e idempotente. |
| `REQ-021` | V1 ejecuta como máximo un delivery activo por repo target. |
| `REQ-022` | Implementer trabaja en un worktree durable, limitado al write-set y sin credenciales compartidas. |
| `REQ-023` | Candidate es inmutable y verify autoritativo corre contra su SHA exacto. |
| `REQ-024` | Reviewer independiente juzga el candidate exacto sin editar ni integrar. |
| `REQ-025` | Candidate Integration usa FF-only, CAS, receipt y reconcile sin merge/squash automático. |
| `REQ-026` | Task completion es posterior y separada; un crash después de integrar reanuda sólo completion. |
| `REQ-027` | Toda señal visible declara source, observedAt, freshness y disponibilidad honesta. |
| `REQ-028` | Todo error operativo, incluido un estado blocked, tiene una acción de recovery tipada y no destructiva; blocked nunca es un dead end. |
| `REQ-029` | La web cubre iniciar/reanudar proyecto y cambiar/pausar/reordenar scope sin CLI. |
| `REQ-030` | Backup cifrado tiene digest/read-after-write y restore rehearsal verificable. |
| `REQ-031` | S3 aplica el gate compuesto de complejidad y falla ante mecanismos sin consumer/recovery. |
| `REQ-032` | El target no conserva runtime, storage, config ni vocabulario operacional legacy. |
| `REQ-033` | Learning y policy engines quedan fuera de esta implementación. |
| `REQ-034` | El aislamiento v1 se declara operativo, no adversarial, y esa limitación es visible. |
| `REQ-035` | El human acepta o pide cambios sobre el resultado final del sprint mediante un checkpoint durable, sin confundirlo con task completion. |
| `REQ-036` | Verify failure y review changes-requested vuelven a un implementer con evidencia y límite de attempts; nunca dejan un dead end ni requieren lanzamiento humano. |
| `REQ-037` | Opiniones operativas v1 viven en una configuración de instancia validada y visible, no como literales dispersos. |
| `REQ-038` | Human attention se mide con eventos tipados y quality guards, sin contar una misma decisión dos veces. |
| `REQ-039` | El scheduler elige ready tasks por un orden total autoritativo y reorder modifica exactamente ese orden. |
| `REQ-040` | Attempts exhausted y review rejected pueden replanificarse o abandonarse; el sprint todavía alcanza outcome sin ocultar el fracaso. |

La cobertura normativa `REQ → package → acceptance` está en
[COVERAGE.md](../../plans/target-v2/COVERAGE.md). Un requisito sin prueba
asignada bloquea el gate del slice.

## 1. Producto aceptado

El recorrido obligatorio es:

`project/intent → human-interface → planner → refuter → human confirmation →
sprint/tasks → implementer → candidate → reviewer → verify →
Candidate Integration → task completion → human sprint outcome`

El founder opera únicamente desde la superficie web. Backend ejecuta la
coreografía mecánica. Ningún recorrido target usa CLI operacional, `serve`,
SQLite o acceso directo a storage.

## 2. Deployment y stack

Repositorio npm workspaces:

```text
apps/
  backend/
  frontend/
packages/
  contracts/
```

- Node.js >=22.13, TypeScript strict.
- Backend: Fastify, Zod, `pg` + Kysely, Pino.
- Frontend: React, Vite, React Router, TanStack Query.
- Tests: Vitest; E2E: Playwright.
- Postgres es la única Operational Store.
- Docker Compose levanta `postgres` y `backend`; `frontend` puede ser profile
  separado en dev y build estático servido por backend en producción local.
- MCP usa Streamable HTTP dentro del backend. Stdio sólo puede existir como
  thin adapter sin reglas si un harness lo exige.
- OpenCode es el primer `AgentExecutionPort` adapter.
- No Redis, broker, GraphQL, WebSocket, event sourcing, microservicios de
  dominio ni Agent Runtime service.

Configuración de instancia:

- `config/instance.json` es la única fuente committed de opiniones operativas
  v1 y valida contra un schema versionado al startup;
- incluye `tier`, `delivery.maxConcurrent`, `delivery.maxAttempts`,
  `agent.noObservableProgressSeconds` e `integration.strategy`;
- valores target iniciales: `TIER-2`, `1`, `3`, `600`,
  `fast-forward-only`;
- secretos y endpoints externos usan environment references, nunca el archivo;
- backend expone una vista read-only redactada; un literal distinto en código
  falla el config contract test.

## 3. Organización y dependencias

Backend se organiza por módulo de producto:

```text
apps/backend/src/
  modules/<module>/
    domain/
    application/
    infrastructure/
    interface/
  platform/
    config/
    http/
    postgres/
    events/
```

Frontend:

```text
apps/frontend/src/
  app/
  features/<feature>/
  shared/
```

Contratos compartidos:

```text
packages/contracts/src/<feature>/
```

Reglas:

- domain/application no importan Fastify, Kysely, `pg`, MCP, Git u OpenCode;
- adapters dependen de ports internos, nunca al revés;
- no se crea una interface por función trivial;
- una frontera externa o efecto peligroso sí requiere port;
- HTTP y MCP se derivan del mismo Operation Registry;
- contratos no duplican lógica de dominio;
- central composition roots sólo los modifica el integration package de cada
  slice.

## 4. Principals y autoridad

Principals externos:

- `human`;
- `agent`.

`system` es actor de audit interno, no principal autenticable.

Authority classes de una operation:

- `agent-owned`;
- `delegable`;
- `human-required`;
- `system-only`.

Human-interface siempre actúa como agent. Un `DelegationGrant` fija:

- human session;
- project;
- conversation;
- role;
- operation IDs;
- versión;
- expiry;
- revocación.

Una operation `human-required` nunca se ejecuta con agent credentials:

1. agent crea `HumanProposal` con payload canónico, digest y expected version;
2. frontend muestra operación, diff y consecuencias;
3. human confirma/rechaza el digest exacto;
4. backend revalida session, grant, digest y CAS;
5. receipt enlaza proposal, agent y human confirmation.

Clasificación v1:

| Operation | Authority |
|---|---|
| reads y explicación | delegable |
| solicitar planning/refutation | delegable |
| crear agent artifacts propios | agent-owned |
| amend/accept/reject intent o plan | human-required |
| cambiar scope/prioridad/preferencia/riesgo | human-required |
| claims, lifecycle, verify, integration, completion | system-only |

## 5. Autenticación

Human:

- token bootstrap de un uso;
- session cookie HttpOnly, Secure cuando aplique, SameSite=Strict;
- Origin validation en mutaciones;
- session durable con expiry/revocation;
- token bootstrap se guarda hasheado y se invalida tras consumo.

Agent:

- bearer capability firmada;
- project + role + conversation/attempt + allowed operations + expiry;
- capability revocable por version/revocation state del grant/attempt;
- nunca contiene DB credential, human cookie o shared admin secret.

Sólo liveness es anónima.

## 6. Estado y tablas esperadas al cierre de S3

El siguiente manifest es presupuesto, no permiso para comprimir invariantes en
JSONB:

| # | Tabla | Owner |
|---:|---|---|
| 1 | `projects` | projects |
| 2 | `intent_versions` | projects |
| 3 | `human_sessions` | identity |
| 4 | `conversations` | conversations |
| 5 | `conversation_messages` | conversations |
| 6 | `delegation_grants` | authority |
| 7 | `human_proposals` | authority |
| 8 | `jobs` | jobs |
| 9 | `job_steps` | jobs |
| 10 | `job_attempts` | jobs |
| 11 | `job_events` | jobs |
| 12 | `app_events` | events |
| 13 | `artifacts` | artifacts |
| 14 | `sprints` | planning |
| 15 | `tasks` | tasks |
| 16 | `task_dependencies` | tasks |
| 17 | `workspaces` | delivery |
| 18 | `candidates` | delivery |
| 19 | `reviews` | review |
| 20 | `integration_receipts` | integration |

Agregar una tabla exige actualizar el manifest con use case, lifecycle,
invariante, query, constraint y test. No se crean tablas genéricas de
idempotency, capabilities, backups, signals o completion si un event/receipt
inmutable existente impone la misma invariante.

Tablas técnicas creadas por la herramienta de migración no cuentan como tablas
de aplicación, pero el reporte de complejidad debe enumerarlas por separado.

Postgres guarda estado actual más eventos append-only. No se reconstruye toda
la aplicación desde eventos.

## 7. Estados canónicos

```text
HumanProposal:
pending | confirmed | rejected | expired

Job:
pending | running | waiting-human | blocked | succeeded | failed | cancelled

JobStep:
pending | claimed | running | blocked | succeeded | failed | cancelled

Task:
planned | ready | paused | running | review | integrating | integrated |
completed | blocked | cancelled | abandoned

Sprint:
proposed | active | awaiting-acceptance | accepted | changes-requested |
cancelled

Review verdict:
approved | changes-requested | rejected

Integration outcome:
integrated | already-integrated | target-moved | rejected | ambiguous
```

No se agregan sinónimos. Toda transición valida expected version/status y
emite evento en la misma transacción.

## 8. Project e intent

- Project tiene una única intent version activa.
- Intent versions son append-only.
- Cada versión guarda parent, author principal, canonical payload, digest,
  reason y timestamps.
- Activación usa CAS contra expected active version.
- Plan, task y candidate referencian la intent version exacta.
- Intent amend marca planning artifacts dependientes como stale; no reescribe
  historia.

## 9. Conversation y human-interface

- Conversation es durable y project-scoped.
- Provider session es disposable y se registra en attempt metadata.
- Se persisten mensajes visibles, tool calls normalizadas y receipts; no
  chain-of-thought.
- Context pack se compila desde project/intent/role/authority vigentes y guarda
  digest.
- Human-interface es multi-turno y no está ligado a un único job step.
- Un nuevo provider session puede reconstruir el contexto sin pedir al human
  repetir intent.

## 10. Operation Registry

Cada operation declara una vez:

- stable ID;
- Zod input/output;
- authority class y scopes;
- sync o durable;
- idempotency/CAS;
- event/receipt;
- problem codes y recovery hint.

OpenAPI, HTTP handlers y MCP tools se derivan. Contract tests fallan si una
operation aparece con policy/schema distinto entre transportes.

## 11. HTTP/SSE

- Prefijo `/api`.
- DB-local: `200/201`.
- Durable work: `202 {jobId,statusUrl}`.
- CAS/state conflict: `409`.
- Semantic validation: `422`.
- Auth: `401`; authority: `403`.
- Errors: `application/problem+json`.
- SSE: `GET /api/events`, sequence durable y `Last-Event-ID`.
- Ausencia de señal se representa `unavailable`, nunca success/zero.

Rutas de producto:

```text
/api/auth/*
/api/projects/*
/api/conversations/*
/api/human-proposals/*
/api/plans/*
/api/sprints/*
/api/tasks/*
/api/jobs/*
/api/candidates/*
/api/reviews/*
/api/integrations/*
/api/operations/*
/mcp
```

No existen `/packets`, `/dispatch` o `/promotion`.

## 12. Jobs y efectos

Un único Postgres job engine:

- claims por CAS/lease;
- un worker loop;
- attempts append-only;
- heartbeat/expiry durable;
- restart recovery;
- `LISTEN/NOTIFY` sólo optimiza wake-up; polling es fallback.

Effect Registry por kind:

- input/receipt schemas;
- effect key;
- prepare;
- invoke;
- probe;
- reconcile;
- retry/timeout;
- `not-started | completed | ambiguous`.

`ambiguous` bloquea. No retry ciego.

## 13. Roles v1

- `human-interface`;
- `planner`;
- `refuter`;
- `implementer`;
- `reviewer`.

Planner/refuter/implementer/reviewer usan attempts/sessions separados.
Reviewer no puede ser producer. Refuter y sus selection policies quedan
explícitamente sujetos a evaluación posterior, no se generalizan ahora.

## 14. Planning mínimo

Artifact `planning-cycle-v1`:

- project + intent version/digest;
- plan;
- refutation findings;
- human decision;
- sprint proposal;
- task proposals exactas;
- stage y producer identity.

V1 soporta un plan, una refutation y accept/reject/amend simple. No incorpora
policy engine, scoring, múltiples reviewers o resolución universal de
findings.

Materialización es idempotente: mismo accepted artifact produce mismos
sprint/tasks o el receipt previo.

## 15. Delivery

- Un delivery activo por repo target.
- Al materializar, tasks sin dependencies quedan `ready`; las demás
  `planned`.
- Cuando no hay delivery activo, worker inicia automáticamente la siguiente
  task `ready`; `startTaskDelivery` es system-only y no aparece como botón
  humano.
- Cada task tiene `position` autoritativa. Selección:
  dependencies satisfechas, `status=ready`, luego `position ASC`,
  `createdAt ASC`, `taskId ASC`; el claim CAS ocurre en la misma transacción.
- Workspace ref durable; nunca cwd ambiental.
- Worktree por task/attempt.
- OpenCode corre inicialmente como child process controlado.
- Environment allowlist, sin human/DB/shared credentials.
- MCP capability es el único acceso a application authority.
- V1 ofrece aislamiento operativo y detección, no containment adversarial.
- Antes de usuarios externos/untrusted harnesses se exige otro
  `ExecutionSandboxPort` adapter.

Candidate inmutable guarda:

- task/intent/plan exactos;
- base SHA + expected target SHA + candidate SHA;
- diff digest;
- workspace;
- producer attempt/session;
- verify evidence.

Reviewer recibe candidate exacto y no edita.

Feedback loop v1:

- `delivery.maxAttempts` viene de instance config y vale 3 inicialmente;
- verify failure o review `changes-requested` conserva toda evidencia, mueve
  task a `ready` y crea un nuevo attempt con candidate/review/verify previos en
  el context pack;
- review `rejected` mueve task a `blocked` y requiere replan/abandon humano;
- al agotar attempts, task queda `blocked` con proposal/recovery tipada;
- retry conserva `position`; el límite de attempts evita starvation;
- blocked no ocupa el delivery slot y el worker continúa con la siguiente
  ready;
- completar una task desbloquea dependents cuyos prerequisites terminaron;
- no se reescribe candidate/review/attempt previo.

## 16. Candidate Integration

`IntegrationGate` es una validación pura:

- task/candidate vigentes;
- reviewer independiente y verdict approved;
- clean verify inmediato contra candidate SHA;
- target observado igual a expected target SHA;
- workspace/candidate limpios.

Job `candidate-integration`:

1. `integrateCandidate(candidateId, expectedTargetSha)`:
   fast-forward-only CAS; produce `IntegrationReceipt`;
2. `completeTask(taskId, integrationReceiptId)`:
   transición DB local; produce `TaskCompletionReceipt` en event/artifact.

Si candidate ya es ancestro: `already-integrated`. Si target avanzó fuera del
candidate: `target-moved`; candidate/verify/review nuevos. No merge, squash ni
conflict resolution automática en v1.

UI diferencia `Verificando → Integrando → Integrado → Completado`.

## 17. Aceptación final del sprint

- `completeTask` sigue siendo un hecho mecánico y no representa aprobación
  humana.
- Cuando todas las tasks están `completed | cancelled | abandoned`, backend
  genera artifact `sprint-outcome-v1` y mueve sprint
  `active→awaiting-acceptance`.
- El artifact referencia intent/plan/tasks/candidates/reviews/verifies/
  integration receipts exactos y enumera deviations/risks pendientes.
- Una `HumanProposal` `accept-sprint-outcome` exige confirmación o rechazo del
  digest exacto.
- Confirmar mueve sprint a `accepted`.
- Rechazar mueve sprint a `changes-requested` y solicita un planning cycle de
  corrección; no revierte Git, reabre tasks ni crea scope automáticamente.
- Cancel sólo aplica a `planned | ready | paused`. Una task blocked iniciada
  se resuelve mediante HumanProposal exacta:
  - `replan`: crea planning correctivo y, al aceptar replacements, liga y mueve
    la original a `abandoned`;
  - `abandon`: mueve `blocked→abandoned` conservando toda evidencia.
- El outcome enumera cancelled/abandoned y presenta abandoned como desviación,
  nunca como success.
- V1 no agrega checkpoints configurables generales: plan acceptance y sprint
  outcome son los dos checkpoints explícitos.

## 18. Recovery y observabilidad

Acciones humanas tipadas:

- cancel attempt;
- retry sólo cuando probe demuestra seguridad;
- preserve/abandon workspace;
- inspect/reconcile ambiguous effect;
- replan target-moved;
- resume completion;
- recover unavailable provider.

No `force` genérico.

Cada señal visible tiene `source`, `observedAt`, `freshness` y
`available | unavailable | error`. Raw provider output es unverified.

Human attention:

- cada intervención tiene `touchId` estable;
- kinds v1: `attention-request`, `human-initiated-change`, `override`,
  `checkpoint-decision`, `repeated-request`;
- presentar y resolver la misma proposal comparte `touchId` y cuenta una vez;
- se reportan p50/p95 por task aceptada y sprint aceptado junto a
  rejection/reopen/incident/repeated-request rates;
- ocultar una request o degradar quality guards no mejora la métrica.

## 19. Backup

- `pg_dump --format=custom`;
- cifrado AES-256-GCM client-side;
- S3-compatible;
- manifest + digest;
- read-after-write;
- restore one-shot con backend detenido y Postgres temporal;
- rehearsal obligatorio antes de declarar backup operativo.

No tabla de backups: job events + remote manifest son el receipt.

## 20. Target Reset

No hay migración operacional ni convivencia. El reset atómico:

- crea skeleton target y verify;
- preserva autoridades/fixtures explícitas;
- elimina runtime/config/docs legacy;
- termina verde en un único change set.

Git es el archivo del código eliminado. No se guarda `legacy/` en HEAD.

## 21. Complejidad y no-objetivos

Gate al cerrar S3:

- ≤25 tablas target;
- ≤10 módulos con lifecycle;
- un engine/worker/event stream;
- cero estado duplicado;
- cero mecanismo sin consumer/recovery;
- JSONB no oculta constraints.

26–35 tablas requiere architecture review; >35 falla sin decisión humana
documentada.

Fuera del plan:

- learning;
- multi-user/remote;
- adversarial sandbox;
- múltiples deliveries simultáneos;
- merge/squash;
- GitHub PR obligatorio;
- notification providers;
- general risk/refuter policy engine;
- múltiples harness adapters.

## 22. Definition of Done

S4 termina cuando:

- el recorrido completo funciona desde frontend;
- restart no pierde intent/conversation/jobs;
- human-interface no puede impersonar human;
- planner/refuter/reviewer son independientes;
- candidate y verify corresponden al SHA exacto;
- crash integrate→complete reanuda sólo completion;
- sprint outcome se acepta o rechaza desde frontend con receipt durable;
- todo estado fallido/ambiguo tiene recovery;
- backup restaura;
- build/typecheck/test/verify pasan;
- no existe runtime legacy ni vocabulario target prohibido.
