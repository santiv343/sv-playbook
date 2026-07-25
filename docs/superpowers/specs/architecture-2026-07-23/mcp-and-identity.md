# MCP, identidad y delegación

← [índice](README.md) · autoridad: D79/D90/D91

## Principals

La frontera autenticada reconoce:

| Principal | Identidad | Autoridad |
|---|---|---|
| `human` | sesión local | operaciones humanas y confirmaciones |
| `agent` | role + conversation/attempt | capabilities explícitas |

`system` es actor de provenance para trabajo interno del backend, no principal
externo, token ni API privada. El worker in-process no se autentica contra su
propio backend.

## Human-interface

Human-interface siempre es `agent`. Su conversation session:

- puede durar varios turnos;
- referencia project e intent activos;
- no depende de un job-step;
- posee un `DelegationGrant` revocable derivado de una sesión humana viva.

El grant incluye human session, project, operation IDs, version, expiry,
revocation state y agent/conversation identity. No contiene ni deriva el
secret humano.

## Authority registry

Cada application operation tiene una clase:

- `agent-owned`: ejecutable por la autoridad del role;
- `delegable`: requiere agent identity + grant compatible;
- `human-required`: un agent sólo crea una propuesta tipada.

Para `human-required`:

1. human-interface crea proposal con payload/digest/expected version;
2. frontend muestra diff y consecuencias;
3. human confirma exactamente ese digest;
4. backend revalida CAS y ejecuta como human;
5. receipt enlaza proposal y confirmation.

Una proposal stale, alterada o confirmada por otra sesión falla. La UI no
ofrece “aprobar cualquier cambio futuro”.

## MCP

MCP es un adapter run-scoped dentro del backend boundary:

- tools se derivan del mismo operation registry que HTTP;
- capability opaca limita project, role, attempt/conversation, operations y
  expiry;
- llama application services, nunca repositories o Postgres;
- no decide lifecycle, claims, retry, workspace, integration o completion;
- pagina outputs, redacta secrets y registra tool call/receipt seguro;
- token crudo y transcript no aparecen en SSE/logs.

El backend minta y revoca capabilities. OpenCode recibe sólo la capability de
su attempt/conversation.

## Gates

- HTTP y MCP deben exponer idéntica policy por operation ID.
- Agent no puede ejecutar `human-required`.
- Human-interface nunca aparece auditado como human.
- Capability de otro project/attempt, expirada o revocada devuelve `403`.
- Sólo health es anónimo.
