# Target v2 — implementer handoff

Copiar este prompt al agente que va a implementar u orquestar:

> Implementá sv-playbook target v2 desde
> `docs/superpowers/plans/target-v2/README.md`.
>
> Antes de tocar código, leé completos:
>
> 1. `docs/superpowers/specs/architecture-2026-07-23/implementation-contract.md`;
> 2. `docs/superpowers/plans/target-v2/PACKAGE-GUIDE.md`;
> 3. `docs/superpowers/plans/target-v2/COVERAGE.md`;
> 4. `docs/superpowers/plans/target-v2/plan-manifest.json`;
> 5. `docs/superpowers/plans/target-v2/STATUS.md`;
> 6. el package que tomes y los receipts de todos sus blockers.
>
> Empezá por `PKG-000`, el único package `ready`. No implementes un package
> `pending`. Después de cada integración actualizá `STATUS.md` y habilitá sólo
> packages cuyos blockers estén integrados. Los packages de una misma wave
> pueden delegarse en worktrees/agentes separados; no paralelices packages que
> comparten una dependencia todavía no integrada.
>
> Cumplí TDD RED→GREEN, el `Write scope`, todos los acceptance IDs y los stop
> conditions. Creá el receipt en
> `docs/superpowers/plans/target-v2/receipts/PKG-xxx.md` con output literal,
> SHAs, migrations, contratos, desviaciones y riesgos residuales. No uses
> contexto de esta conversación como autoridad.
>
> No rescates ni repares runtime legacy. No agregues CLI operacional,
> SQLite, `serve`, daemon, `/packets`, `/dispatch`, `/promotion`, learning,
> policy engine general, multi-user, sandbox adversarial, merge o squash.
> Si contrato y realidad chocan, detenete con evidencia y proponé una nueva
> decisión; no inventes arquitectura localmente.
>
> `PKG-000` es destructivo por diseño, pero no autoriza borrar archivos
> untracked/ignored del usuario. Antes de ejecutarlo, resolvé targets exactos y
> conservá las autoridades/fixtures enumerados por el package.
>
> Antes y después de cada package ejecutá
> `node docs/superpowers/plans/target-v2/generate-plan.mjs --check`. El manifest
> es la única autoridad del grafo; `PLAN.md` y `COVERAGE.md` son derivados.

## Resultado esperado por entrega

El agente devuelve:

- package y resultado (`integrated | blocked | rejected`);
- base/result SHA;
- receipt path;
- acceptance IDs ejecutados;
- commands y exits;
- próxima wave realmente desbloqueada.

No alcanza con “tests green”: el receipt debe demostrar el recorrido observable
y cada invariante del package.
