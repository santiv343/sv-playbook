# Backend API y application operations

← [índice](README.md) · autoridad: D80/D83/D90–D94

## Una sola capa de aplicación

Frontend HTTP/SSE, MCP y worker llaman el mismo registry de application
operations. Controllers y tools sólo validan transporte, autentican, invocan y
serializan; no contienen reglas de dominio.

Cada operation declara:

- stable operation ID;
- input/output schema;
- authority class y scopes;
- sync o durable job;
- idempotency/CAS;
- events/receipt;
- problem codes y recovery hint.

OpenAPI y MCP schemas se derivan de este registry.

## Operations mínimas

| Caso de uso | Authority | Operation |
|---|---|---|
| crear/reanudar proyecto | human | `createProject`, `resumeProject` |
| leer intención/estado | human/delegable | `getActiveIntent`, `getProjectState` |
| conversar | human | `sendHumanInterfaceTurn`, `getConversation` |
| proponer intent/scope | delegable | `proposeIntentAmendment`, `proposeScopeAmendment` |
| solicitar especialistas | delegable | `requestPlanning`, `requestRefutation` |
| decisión humana | human | `listHumanProposals`, `confirmProposal`, `rejectProposal` |
| outcome final | human | `getSprintOutcome`, confirm/reject proposal exacta |
| evidencia | human/delegable | `getJob`, `getTaskDelivery`, `getCandidate`, `getReview`, `getIntegrationReceipt` |
| recovery semántico | human | `requestBlockedTaskReplan`, `abandonBlockedTask` |
| recovery mecánico elegible | human/system | `retrySafeStep`, `reconcileEffect`, `preserveWorkspace`, `abandonAttempt`, `replanTargetMoved` |
| lifecycle | system-only | `materializeSprintAndTasks`, `startTaskDelivery`, `createCandidate`, `verifyCandidate`, `integrateCandidate`, `completeTask`, `produceSprintOutcome` |

El worker invoca lifecycle automáticamente. El human observa y decide
proposals; nunca inicia implementer/reviewer/integration manualmente.

La ruta target usa `/projects`, `/intents`, `/plans`, `/sprints`, `/tasks`,
`/jobs`, `/candidates`, `/integrations` y `/human-proposals`. No usa
`/packets`, `/dispatch` ni `/promotion`.

## Semántica

- DB-local read/create: `200/201`.
- Durable/effectful job: `202 { jobId, statusUrl }`.
- CAS/state conflict: `409`.
- Schema/semantic validation: `422`.
- Missing/invalid auth: `401`; valid principal without authority: `403`.
- Errors: `application/problem+json` con `code`, `detail`, `hint`,
  `violations`, `traceId`; sin stack/secret/raw output.
- Creates usan client/op key estable; amendments y confirmations usan expected
  version/digest.
- Events usan sequence durable; SSE reanuda con `Last-Event-ID`.

## Worker

El worker vive en el backend deployment. Toma claims durables y llama
application services directamente. No existen endpoints internos de
claim/heartbeat ni runtime credential. Claims, heartbeats y expiración siguen
siendo transiciones Postgres auditadas con actor `system`.

## Tests

- Domain/application sin HTTP.
- Repositories, transactions, claims y SSE contra Postgres real.
- Contract test registry→OpenAPI/MCP.
- Auth matrix por operation.
- Restart/fault injection en cada durable/effect boundary.
