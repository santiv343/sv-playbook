# Decisiones operacionales

← [índice](README.md) · autoridad: D12/D22/D62/D76/D77/D90/D91

## Deployment

Docker Compose:

- `postgres`;
- `backend` (HTTP/SSE + MCP adapter + worker);
- `frontend`;
- `minio` sólo en profile de backup/test.

No Agent Runtime service, Redis, broker, Kubernetes ni Docker socket en
backend. OpenCode/harness es un proceso controlado por `AgentExecutionPort`;
un adapter de aislamiento futuro puede usar contenedor sin cambiar autoridad.

Sólo frontend/backend humano publican loopback. Postgres/MinIO son privados.
Startup detecta Docker daemon ausente y devuelve recovery hint.

## Frontend

React + Vite + TypeScript strict, React Router y TanStack Query. Sin Redux,
design system o forms framework inicial. Frontend no monta workspace ni recibe
secrets. Es la única superficie operacional humana final.

## Workspaces

Backend crea un worktree por task/attempt bajo
`<repo>/.worktrees/<task-id>`. DB guarda workspace ref relativo y candidate
SHA, no cwd ni path absoluto ambiental.

`ExecutionSandboxPort` v1 impone una frontera operacional:

- worktree asignado como cwd y único write-set autorizado;
- process identity/group cancelable;
- environment allowlist;
- MCP capability como acceso compartido;
- detección de escrituras fuera de scope y cleanup verificable.

Boundary tests cubren parent/sibling, symlink, subprocess y env/secrets.
Detectar un escape bloquea el attempt; v1 no promete containment frente a un
proceso malicioso. Cleanup se bloquea ante cambios no integrados, job/lease
vivo o estado ambiguo.

## Naming

- Work item: `task`; API `/tasks`; “packet” sólo histórico.
- Agent invocation: Agent Execution; “dispatch” sólo histórico.
- Git landing: Candidate Integration; “promotion” sólo histórico.
- Admission predicate: `IntegrationGate`.
- Domain completion: `completeTask`, separado del efecto Git.

## Integración

FF-only v1. Un target moved no se resuelve automáticamente: produce candidate
nuevo con verify/review nuevos. Esto conserva la identidad del SHA verificado
y elimina un falso “conflict resolver”.

## Backup

`pg_dump --format=custom`, cifrado client-side, upload S3-compatible,
read-after-write y manifest/digest. Restore es operación one-shot con backend
detenido, DB temporal, validación y swap con rollback. Rehearsal periódico
contra Postgres descartable.
