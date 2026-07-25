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
