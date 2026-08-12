# Runtime durable y Candidate Integration

← [índice](README.md) · autoridad: D74/D75/D90/D91/D94

## Un engine

Postgres guarda jobs, steps/attempts, events, immutable artifacts y receipts.
Un worker in-process toma claims con CAS/lease. No hay segunda cola, daemon,
runtime service o state machine por adapter.

Un step es:

- DB-local y transaccional; o
- efecto externo gobernado por Effect Registry.

## Effect Registry

Cada effect kind declara:

- input/receipt schemas;
- effect key;
- prepare e invoke;
- evidencia provider-side para probe;
- reconcile;
- outcome `not-started | completed | ambiguous`;
- retry policy y timeout.

Crash injection prueba antes/después de invoke y antes/después de receipt.
`ambiguous` bloquea con evidence + recovery action; nunca retry ciego.

Effects iniciales: agent session/turn/cancel, Git workspace/provision,
Candidate Integration y backup upload.

## Agent Execution

Backend:

1. construye RunSpec/context digest;
2. prepara sandbox/worktree cuando aplica;
3. minta MCP capability;
4. invoca OpenCode por `AgentExecutionPort`;
5. observa/probea provider;
6. valida output schema;
7. persiste artifact/receipt;
8. decide la transición mecánica.

Harness no recibe DB, human secret, backend credential, S3/GitHub admin token
ni autoridad de lifecycle.

## Candidate y review

Candidate inmutable referencia task version, intent/plan, base/target SHA,
candidate SHA, diff digest, workspace, producer attempt y verify evidence.

Reviewer recibe ese candidate exacto en otra session/attempt. Verdict aprobado
no integra: sólo satisface parte de `IntegrationGate`.

## Candidate Integration

`IntegrationGate` es validación pura:

- candidate/task vigentes;
- reviewer independiente y verdict aprobado;
- verify green inmediato contra candidate SHA;
- target observado igual a expected SHA;
- workspace/candidate limpios.

Job `candidate-integration`:

1. `integrateCandidate(candidateId, expectedTargetSha)` actualiza target con
   CAS fast-forward-only y produce `IntegrationReceipt`;
2. `completeTask(taskId, integrationReceiptId)` valida receipt y produce
   `TaskCompletionReceipt`.

Outcomes:

- `integrated`;
- `already-integrated` si candidate ya es ancestro;
- `target-moved` si target avanzó fuera del candidate;
- `rejected` si admission/verify falla;
- `ambiguous` si no puede probarse el resultado.

No merge/squash/conflict-resolution v1. `target-moved` requiere candidate,
verify y review nuevos. El estado intermedio Integrado es durable y visible.

## Recovery

Cada estado ofrece sólo acciones válidas: retry safe, cancel, probe/reconcile,
preserve/abandon workspace, replan target-moved y resume completion.
`attempts-exhausted` y `review-rejected` ofrecen replan/abandon task por
proposal humana exacta. Blocked work libera el delivery slot; no existe force
genérico.

## Orden de delivery

Ready tasks se seleccionan por dependencies satisfechas, `position`,
`createdAt` y `taskId`, en ese orden. Retry conserva position pero está acotado
por config. Reorder cambia position por CAS. No existe “next task” inferida por
orden de lectura o timestamp solamente.
