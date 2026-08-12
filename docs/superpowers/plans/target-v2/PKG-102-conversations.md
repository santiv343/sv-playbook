# PKG-102 — Durable conversations

**Type:** AFK

**Blocked by:** PKG-029

**Coverage source:** `REQ-012=AC1..AC6`
**Outcome:** human crea/reanuda conversaciones project-scoped con mensajes
durables y provider sessions descartables.

## What to build

- Tablas `conversations`, `conversation_messages` (migration prefix `050`).
- Use cases create/list/get conversation, append human/agent/tool message.
- Message kinds y provenance cerrados; no chain-of-thought.
- Context source references y context digest por agent turn placeholder.
- Cursor pagination estable.
- Feature web conversation list/thread/composer; sin ejecutar agent todavía.
- Eventos `ConversationCreated`, `MessageAppended` con payload seguro.
- Plugin exportable y ports para PKG-103/109.

## Write scope

- `apps/backend/src/modules/conversations/`;
- `apps/frontend/src/features/conversations/`;
- `packages/contracts/src/conversations/`;
- migration `050_*`;
- tests propios.

## Acceptance criteria

- `PKG-102-AC1`: conversation sólo pertenece a un project/session autorizada.
- `PKG-102-AC2`: append idempotente por client message ID.
- `PKG-102-AC3`: restart/pagination reconstruyen orden exacto.
- `PKG-102-AC4`: tool/agent provenance no se atribuye al human.
- `PKG-102-AC5`: schema rechaza chain-of-thought/raw secret fields.
- `PKG-102-AC6`: UI conserva draft/retry visual ante network failure.

## Stop conditions

- Requiere provider transcript como source of truth.
- Propone almacenar messages sólo en job events.
- Necesita AgentExecution implementation.

## Completion receipt additions

Message schema/kinds, pagination semantics y retention assumption.
