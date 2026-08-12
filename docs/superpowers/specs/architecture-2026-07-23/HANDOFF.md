# Handoff — Target Reset y ciclo target

Leé primero [README.md](README.md). Este archivo permite retomar en frío.

## Objetivo vigente

Implementar directamente:

`intent → human-interface → planner/refuter → tasks → implementer → reviewer →
Candidate Integration → completed → sprint outcome`

La forma de producto es frontend + backend + Postgres + MCP. No se dogfoodea
CLI/`serve`/SQLite como etapa productiva intermedia.

## Estado exacto al 2026-07-24

- Rama: `docs/arch-simplification-audit-2026-07-23`.
- HEAD conocido: `d408294`.
- PR #209 abierta con 19 commits hasta el handoff previo.
- D61–D94 y el spec/plan target están en el working tree; `src/` no fue
  modificado por esta auditoría.
- La historia del runtime actual y PR #205/#206 es evidencia histórica, no
  arquitectura a conservar.

## Decisiones cerradas

1. Mismo repo, slices target; no repo nuevo ni branch paralela larga.
2. Postgres desde Slice 0; SQLite no recibe adapter target.
3. Frontend React/Vite; backend modular monolith; MCP dentro del boundary del
   backend; worker in-process.
4. Principals externos: human y agent. Actor system sólo para audit interno.
5. Human-interface usa `DelegationGrant`; acciones reservadas se proponen y el
   humano confirma el payload exacto.
6. Roles iniciales: human-interface, planner, refuter, implementer, reviewer.
7. `task` reemplaza `packet`.
8. `Candidate Integration` reemplaza `promotion`.
9. Integración v1 FF-only/CAS; integration y task completion son steps
   distintos.
10. D92 elimina la convivencia: el legacy sin usuarios se borra en un Target
    Reset atómico que también deja skeleton/build/verify target verdes.
11. Learning y la selection policy/generalización del refuter quedan fuera;
    el refuter único del tracer permanece en S2.
12. Task completion es mecánico; aceptación/rechazo humano ocurre sobre el
    outcome final del sprint y nunca revierte Git silenciosamente.
13. Scheduler usa `position/createdAt/taskId`; blocked work se resuelve por
    replan o abandon y no impide cerrar el sprint.

## Próximo paso real

Ejecutar [los implementation packages](../../plans/target-v2/README.md),
empezando por `PKG-000`:

- preservar autoridades/fixtures allowlisted;
- crear workspaces/build/verify target;
- retirar runtime/config/docs legacy;
- terminar el reset verde en un único change set.

Después se ejecutan las olas del grafo. Ningún agente toma un package si sus
dependencies no están integradas.

## Disciplina

- La próxima decisión de auditoría es D95.
- Todo cambio normativo se propaga al spec limpio en la misma pasada.
- Si algo se cuestiona dos veces, volver a fuente/código real.
- Ningún slice se demuestra con CLI, `serve`, DB manual o afirmación de agente.
- Nada se llama implementado mientras sólo exista en docs.
- Ningún package puede cambiar decisiones de
  [implementation-contract.md](implementation-contract.md).
- Learning y policies diferidas no se implementan de pasada.
