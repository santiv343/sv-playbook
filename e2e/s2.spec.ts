import { expect, test } from "@playwright/test";

// PKG-209 S2 E2E gate: the conversation -> plan -> findings -> proposal ->
// board chain, driven through the real HTTP server (real Postgres, real
// authority/registry/job-engine wiring — the SAME app.ts composes for
// production). Determinism (stop condition guard: never assert on live
// model wording): the backend under test MUST be started with
// SVP_FAKE_AGENT_EXECUTION=1, which swaps OpenCodeAgentExecutionPort for
// ScriptedAgentExecutionPort (fixed planner output; the refuter's own
// "no material findings" submission via the real authority operation).
// This is a SEPARATE runner from PKG-029's Docker-compose stack (see
// e2e/README.md's "S2 fixture" section) — started directly via `tsx`
// against a dedicated Postgres database, because the compiled Docker
// image's contracts package (committed as TypeScript source, run
// directly by the container's Node) currently fails ESM extension
// resolution for relative `./x.js` imports of `./x.ts` siblings under
// plain `node` (a pre-existing gap, not introduced by this package —
// documented as a residual risk in the PKG-209 receipt, not fixed here).
//
// Required environment:
//   SVP_E2E_BOOTSTRAP_TOKEN — the same token the S2 fixture server was
//                             started with.
// Optional:
//   SVP_E2E_BASE_URL        — default http://localhost:18080.

const BASE_URL = process.env.SVP_E2E_BASE_URL ?? "http://localhost:18080";
const BOOTSTRAP_TOKEN = process.env.SVP_E2E_BOOTSTRAP_TOKEN;

async function pollUntilReady(deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    const status = await fetch(`${BASE_URL}/api/health/ready`)
      .then((res) => res.status)
      .catch(() => 0);
    if (status === 200) return;
    if (Date.now() > deadline) {
      throw new Error(
        `stack not ready within ${deadlineMs}ms (last status ${status})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

test.beforeAll(async () => {
  if (!BOOTSTRAP_TOKEN) {
    throw new Error("SVP_E2E_BOOTSTRAP_TOKEN is required");
  }
  await pollUntilReady(60_000);
});

test("PKG-209: conversation -> plan -> findings -> proposal -> board, end to end", async ({
  page,
}) => {
  test.setTimeout(60_000);

  // --- Bootstrap + create the project (same UI flow PKG-029 proved) ---
  await page.goto("/auth");
  await page
    .locator('[data-auth-form="bootstrap"] input[name="token"]')
    .fill(BOOTSTRAP_TOKEN!);
  await page
    .locator('[data-auth-form="bootstrap"] button[type="submit"]')
    .click();
  await expect(page).toHaveURL(/\/projects$/);

  await page
    .locator('[data-project-create="true"] input[name="name"]')
    .fill("s2-e2e-project");
  await page
    .locator('[data-project-create="true"] textarea[name="goal"]')
    .fill("prove the S2 slice end to end");
  await page
    .locator('[data-project-create="true"] textarea[name="context"]')
    .fill("playwright S2 fixture, scripted agent execution");
  await page
    .locator('[data-project-create="true"] button[type="submit"]')
    .click();

  const item = page.locator("[data-project-item]");
  await expect(item).toHaveCount(1);
  await item.locator("button").click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);

  // --- Navigate to the plan/board surface (conversation -> plan leg) ---
  await page.locator('a[href$="/plan"]').click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/plan$/);
  await expect(page.locator("[data-plan-board-page]")).toBeVisible();

  // --- Start planning (human-direct trigger; delegable operation) ---
  await expect(page.locator('[data-action="start-planning"]')).toBeVisible({
    timeout: 10_000,
  });
  await page.locator('[data-action="start-planning"]').click();

  // The planning-turn job runs through the REAL worker loop + the
  // deterministic ScriptedAgentExecutionPort; the onStepOutcome hook turns
  // the succeeded job into the `planned` artifact. Poll for the
  // "Start refutation" button, which only appears once a `planned`
  // artifact exists with no `refuted` sibling yet.
  await expect(page.locator('[data-action="start-refutation"]')).toBeVisible({
    timeout: 20_000,
  });

  // --- Start refutation (findings leg) ---
  await page.locator('[data-action="start-refutation"]').click();

  // The refutation-turn job's scripted port submits the REAL
  // planning.refuter.request-refutation operation mid-turn, creating the
  // `refuted` artifact — the proposal the human is about to decide over.
  await expect(page.locator("[data-plan-decision-view]")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator("[data-plan-milestones]")).toContainText(
    "S2 E2E fixture milestone",
  );
  await expect(page.locator("[data-plan-task-proposals]")).toContainText(
    "S2 E2E fixture task",
  );

  // --- Human accepts the EXACT bundle shown (proposal leg) ---
  await page.locator('[data-action="accept-plan"]').click();

  // --- Board leg: the accepted plan materialized a sprint/task ---
  await expect(page.locator("[data-sprint-board]")).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator("[data-task-list] [data-task-id]")).toHaveCount(1);
  await expect(page.locator("[data-task-list]")).toContainText(
    "S2 E2E fixture task",
  );
});
