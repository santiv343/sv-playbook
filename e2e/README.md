# S0 E2E gate (PKG-029)

Playwright against the real Compose deployment (Postgres + backend serving
the production frontend build). No mocks, no direct database access: the
product journey runs through the browser and the HTTP/SSE API only (AC6).

This gate is deliberately **not** part of `npm run verify`: it requires
Docker and a Playwright browser download. It is the slice acceptance gate
and runs on demand (and in CI once a Docker+browser runner exists).

## Run

```bash
# one-time: browser download (installs outside the repo)
npx playwright install chromium

# fresh stack (fresh-clone evidence: run these inside an extracted
# `git archive` copy — see the PKG-029 receipt)
export SVP_BOOTSTRAP_TOKEN="<min 32 chars, uncommitted>"
docker compose up -d --build
docker compose run --rm backend node apps/backend/dist/platform/postgres/migrate.js

# gate
SVP_E2E_BOOTSTRAP_TOKEN="$SVP_BOOTSTRAP_TOKEN" \
SVP_E2E_RESTART_CMD="docker compose restart" \
npm run test:e2e
```

Environment:

- `SVP_E2E_BOOTSTRAP_TOKEN` (required): the same secret reference compose
  provisions. Never committed.
- `SVP_E2E_RESTART_CMD` (required): the exact stack-restart command AC2
  executes and logs into the receipt.
- `SVP_E2E_BASE_URL` (optional): defaults to `http://localhost:18080`.

Determinism: every wait polls a condition (readiness, URL, element state,
event arrival) with a deadline; AC3 orders its two amendments sequentially,
so the 409 does not depend on a race; the SSE duplicate check uses a drain
window of several server poll cycles after the last expected event.

## S2 fixture (PKG-209)

`e2e/s2.spec.ts` proves the conversation -> plan -> findings -> proposal ->
board chain end to end through the real HTTP server. It needs a
DETERMINISTIC agent-turn adapter (stop condition: never assert on live
model wording) — the backend must be started with
`SVP_FAKE_AGENT_EXECUTION=1`, which swaps `OpenCodeAgentExecutionPort` for
`ScriptedAgentExecutionPort` (fixed planner output; the refuter's "no
material findings" submission via the real `request-refutation` operation,
in-process — no live model, no child process).

This fixture runs against a server started directly via `tsx` (NOT the
Docker Compose stack `e2e/s0.spec.ts` uses), because the compiled Docker
image currently fails to resolve the committed `packages/contracts`
TypeScript source's relative `./x.js` imports of `./x.ts` siblings under
plain `node` (a pre-existing gap this package found but did not fix — see
the PKG-209 receipt's residual risks). `tsx` resolves this correctly.

```bash
# fresh dedicated Postgres database
docker exec <postgres-container> psql -U svp -d postgres -c "CREATE DATABASE svp_e2e;"

# migrate
SVP_DATABASE_URL="postgres://svp:svp@localhost:<port>/svp_e2e" \
SVP_BOOTSTRAP_TOKEN="<32+ chars>" \
SVP_ALLOWED_ORIGINS="http://localhost:18080" \
node apps/backend/dist/platform/postgres/migrate.js

# start the S2 fixture server (note SVP_FAKE_AGENT_EXECUTION=1)
SVP_DATABASE_URL="postgres://svp:svp@localhost:<port>/svp_e2e" \
SVP_BOOTSTRAP_TOKEN="<32+ chars>" \
SVP_ALLOWED_ORIGINS="http://localhost:18080" \
SVP_PORT=18080 SVP_HOST=127.0.0.1 \
SVP_FAKE_AGENT_EXECUTION=1 \
SVP_FRONTEND_DIST="apps/frontend/dist" \
npx tsx apps/backend/src/main.ts &

# gate
SVP_E2E_BOOTSTRAP_TOKEN="<the same 32+ char token>" \
npx playwright test e2e/s2.spec.ts
```

Environment: `SVP_E2E_BOOTSTRAP_TOKEN` (required), `SVP_E2E_BASE_URL`
(optional, defaults to `http://localhost:18080`) — same convention as the
S0 fixture.
