# Principios aplicados a esta migración

← [índice](README.md) · autoridad: D61–D94

## Construir el producto elegido

Una etapa transitoria no puede contradecir la forma de producto. Si la decisión
es frontend/backend/MCP/Postgres, el primer tracer se construye allí; no se
convierte el legacy en un MVP paralelo.

## Autoridad nunca implícita

Intermediar lenguaje humano no otorga autoridad humana. Human-interface actúa
como agent, usa un grant limitado y propone las acciones reservadas. El
backend ejecuta una acción humana sólo tras confirmación exacta y registra
ambas autorías.

## Determinismo en backend

Routing, claims, retries seguros, lifecycle, workspace, verify, integration,
completion, cleanup, backup y recovery mecánico son application/runtime
responsibilities. Los agentes reciben sólo residuo semántico.

## Slices verticales honestos

Un slice termina en frontend→backend→Postgres y prueba su riesgo propio. No se
declara “conversación agente” antes de tener ejecución real, ni “integrado”
antes de tener receipt Git.

## Efecto y consecuencia son cosas distintas

Candidate Integration cambia Git; task completion cambia estado de dominio.
Separarlos permite observar, reconciliar y reanudar el crash intermedio sin
mentir ni repetir el efecto.

## Recovery antes de subtraction

No se preserva legacy por nostalgia, pero tampoco se borra el único escape de
un estado ambiguo. Cada retiro sigue:

`characterize → replace → expose recovery → fault-test → remove`.

## Un lenguaje por target

Target usa task, agent execution y Candidate Integration. Packet, dispatch y
promotion sólo describen historia. Evitar traducciones reduce conceptos,
schemas, rutas y errores.

## Volver a la fuente

Cuando un hallazgo es cuestionado, se relee la fuente real y sus call sites.
Más confianza no sustituye evidencia. Una corrección repetida se convierte en
registry, schema, gate, test o principio, no en recordatorio.

## Cero legacy final

El mismo repo conserva historia Git, no dos arquitecturas vivas. Todo
mecanismo sin consumer target se elimina con su configuración, tablas, tests y
documentación de operación.
