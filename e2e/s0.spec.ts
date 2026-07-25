import { execSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

// PKG-029 S0 acceptance gate: the integrated slice journey over the real
// Compose deployment — bootstrap, create project, amend intent, restart
// durability, concurrent conflict recovery, SSE reconnect. No mocks, no
// direct database access, no operational CLI inside the product journey
// (AC6): the only shell command is the stack restart AC2 explicitly tests.
//
// Required environment:
//   SVP_E2E_BOOTSTRAP_TOKEN — the same token compose provisions.
//   SVP_E2E_RESTART_CMD     — the exact command that restarts the stack
//                             (e.g. `docker compose -p s0 restart`).
// Optional:
//   SVP_E2E_BASE_URL        — default http://localhost:18080.

const BASE_URL = process.env.SVP_E2E_BASE_URL ?? "http://localhost:18080";
const BOOTSTRAP_TOKEN = process.env.SVP_E2E_BOOTSTRAP_TOKEN;
const RESTART_CMD = process.env.SVP_E2E_RESTART_CMD;

interface SseEvent {
  sequence: number;
  eventId: string;
  eventType: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

// Shared slice state (serial suite: every test builds on the previous one).
let sessionCookie: { name: string; value: string };
let projectId: string;
let projectUrl: string;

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
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// Bootstrap through the real UI. Retries on failure until the deadline:
// early in a fresh deployment the provisioning retry loop may still be
// catching up, so a 401 here means "not provisioned yet", not a bad token.
// The wait is on the success CONDITION, never on a fixed sleep.
async function bootstrapViaUi(page: Page): Promise<void> {
  const deadline = Date.now() + 60_000;
  await page.goto("/auth");
  await page
    .locator('[data-auth-form="bootstrap"] input[name="token"]')
    .fill(BOOTSTRAP_TOKEN!);
  for (;;) {
    await page
      .locator('[data-auth-form="bootstrap"] button[type="submit"]')
      .click();
    const landed = await page
      .waitForURL(/\/projects$/, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (landed) return;
    if (Date.now() > deadline) {
      throw new Error("UI bootstrap did not succeed within 60s");
    }
    await page.waitForTimeout(1000);
  }
}

async function readSseEvents(options: {
  lastEventId: number;
  stopAfter: number;
  drainMs?: number;
  timeoutMs?: number;
}): Promise<SseEvent[]> {
  const controller = new AbortController();
  const response = await fetch(`${BASE_URL}/api/events`, {
    headers: {
      cookie: `${sessionCookie.name}=${sessionCookie.value}`,
      "last-event-id": String(options.lastEventId),
    },
    signal: controller.signal,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");

  const events: SseEvent[] = [];
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastEventAt = Date.now();
  const deadline = Date.now() + (options.timeoutMs ?? 20_000);
  const drainMs = options.drainMs ?? 2000;

  // Single read loop: racing reader.read() against a timeout would orphan
  // the losing read, and the next frame would resolve THAT orphaned promise
  // and be swallowed. The deadline/drain is enforced by aborting the
  // stream, which rejects the pending read deterministically.
  const watchdog = setInterval(() => {
    const enough =
      events.length >= options.stopAfter && Date.now() - lastEventAt >= drainMs;
    if (enough || Date.now() > deadline) {
      controller.abort();
    }
  }, 100);

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const dataLine = frame
          .split("\n")
          .find((line) => line.startsWith("data: "));
        if (dataLine) {
          events.push(JSON.parse(dataLine.slice(6)) as SseEvent);
          lastEventAt = Date.now();
        }
      }
    }
  } catch {
    // Aborted by the watchdog: the expected termination path.
  } finally {
    clearInterval(watchdog);
    controller.abort();
  }
  return events;
}

test.beforeAll(async () => {
  if (!BOOTSTRAP_TOKEN) {
    throw new Error("SVP_E2E_BOOTSTRAP_TOKEN is required");
  }
  if (!RESTART_CMD) {
    throw new Error(
      "SVP_E2E_RESTART_CMD is required (AC2 restarts the real stack)",
    );
  }
  await pollUntilReady(120_000);
});

test("PKG-029-AC1: fresh deployment — bootstrap, create project, amend intent", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/auth$/);
  await expect(page.locator('[data-auth-form="bootstrap"]')).toBeVisible();

  await bootstrapViaUi(page);
  await expect(page).toHaveURL(/\/projects$/);

  const cookies = await page.context().cookies(BASE_URL);
  const cookie = cookies.find((entry) => entry.name === "svp_session");
  expect(cookie, "session cookie must be set").toBeDefined();
  expect(cookie!.httpOnly).toBe(true);
  sessionCookie = { name: cookie!.name, value: cookie!.value };

  // Create the project through the UI.
  await page
    .locator('[data-project-create="true"] input[name="name"]')
    .fill("s0-acceptance");
  await page
    .locator('[data-project-create="true"] textarea[name="goal"]')
    .fill("prove the S0 slice end to end");
  await page
    .locator('[data-project-create="true"] textarea[name="context"]')
    .fill("playwright against compose");
  await page
    .locator('[data-project-create="true"] button[type="submit"]')
    .click();

  const item = page.locator("[data-project-item]");
  await expect(item).toHaveCount(1);
  await expect(item.locator("[data-project-version]")).toHaveText("1");

  // Navigate into the intent surface.
  await item.locator("button").click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  projectUrl = page.url();
  projectId = projectUrl.split("/").pop()!;
  await expect(page.locator('[data-intent-view="true"]')).toBeVisible();
  await expect(page.locator("[data-intent-version]")).toHaveText("1");
  await expect(page.locator("[data-intent-payload]")).toContainText(
    "prove the S0 slice end to end",
  );

  // Amend the intent (v1 -> v2).
  await page
    .locator('[data-intent-amend="true"] textarea[name="goal"]')
    .fill("prove the S0 slice end to end, refined");
  await page
    .locator('[data-intent-amend="true"] input[name="reason"]')
    .fill("first refinement");
  await page
    .locator('[data-intent-amend="true"] button[type="submit"]')
    .click();
  await expect(page.locator("[data-intent-version]")).toHaveText("2");
});

test("PKG-029-AC2: restarting frontend/backend/Postgres preserves intent and session", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  // The restart itself is the behaviour under test; the command is injected
  // so the receipt records the exact invocation and output.
  const output = execSync(RESTART_CMD!, { encoding: "utf8" });
  console.log(`RESTART_CMD: ${RESTART_CMD}\n${output}`);
  await pollUntilReady(240_000);

  // A brand-new browser context (nothing client-side survives) carrying
  // only the pre-restart session cookie.
  const context = await browser.newContext();
  await context.addCookies([
    { name: sessionCookie.name, value: sessionCookie.value, url: BASE_URL },
  ]);
  const page = await context.newPage();

  await page.goto("/projects");
  // The session survived: no redirect to /auth.
  await expect(page).toHaveURL(/\/projects$/);
  const item = page.locator("[data-project-item]");
  await expect(item).toHaveCount(1);
  await expect(item.locator("[data-project-version]")).toHaveText("2");

  // The intent survived, exactly as amended.
  await item.locator("button").click();
  await expect(page.locator("[data-intent-version]")).toHaveText("2");
  await expect(page.locator("[data-intent-payload]")).toContainText(
    "prove the S0 slice end to end, refined",
  );
  await context.close();
});

test("PKG-029-AC3: concurrent amend — one 409, usable recovery", async ({
  browser,
}) => {
  async function openEditor() {
    const context = await browser.newContext();
    await context.addCookies([
      { name: sessionCookie.name, value: sessionCookie.value, url: BASE_URL },
    ]);
    const page = await context.newPage();
    await page.goto(projectUrl);
    await expect(page.locator('[data-intent-view="true"]')).toBeVisible();
    return { context, page };
  }

  const first = await openEditor();
  const second = await openEditor();

  // Both editors hold a draft against v2. The first amendment wins (v3).
  await first.page
    .locator('[data-intent-amend="true"] textarea[name="goal"]')
    .fill("concurrent edit A");
  await first.page
    .locator('[data-intent-amend="true"] input[name="reason"]')
    .fill("A wins");
  await first.page
    .locator('[data-intent-amend="true"] button[type="submit"]')
    .click();
  await expect(first.page.locator("[data-intent-version]")).toHaveText("3");

  // The second editor still targets v2: deterministic 409 conflict (the
  // submissions are sequential — no timing dependence).
  await second.page
    .locator('[data-intent-amend="true"] textarea[name="goal"]')
    .fill("concurrent edit B");
  await second.page
    .locator('[data-intent-amend="true"] input[name="reason"]')
    .fill("B loses, then recovers");
  await second.page
    .locator('[data-intent-amend="true"] button[type="submit"]')
    .click();

  await expect(
    second.page.locator('[data-intent-conflict="true"]'),
  ).toBeVisible();
  await expect(second.page.locator("[data-conflict-version]")).toHaveText("3");
  await expect(second.page.locator("[data-conflict-hint]")).toContainText(
    "expectedVersion",
  );
  // The human draft is NOT lost.
  await expect(
    second.page.locator('[data-intent-amend="true"]'),
  ).toHaveAttribute("data-draft-preserved", "true");
  await expect(
    second.page.locator('[data-intent-amend="true"] textarea[name="goal"]'),
  ).toHaveValue("concurrent edit B");

  // Recovery is usable: retry the preserved draft against the winner.
  await second.page.locator('[data-conflict-action="retry"]').click();
  await expect(second.page.locator("[data-intent-version]")).toHaveText("4");
  await expect(
    second.page.locator('[data-intent-conflict="true"]'),
  ).toHaveCount(0);

  await first.context.close();
  await second.context.close();
});

test("PKG-029-AC4: SSE reconnect — no loss, no duplication", async () => {
  // Full replay from 0: exactly the four events the suite committed, in
  // order, once each.
  const replay = await readSseEvents({ lastEventId: 0, stopAfter: 4 });
  expect(replay.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
  expect(replay.map((event) => event.eventType)).toEqual([
    "ProjectCreated",
    "IntentAmended",
    "IntentAmended",
    "IntentAmended",
  ]);

  // Reconnect mid-stream: from cursor 2 exactly [3, 4] arrive — no replay
  // of 1-2, no duplicates (the drain window after the last event would
  // surface any duplicate frame).
  const resumed = await readSseEvents({ lastEventId: 2, stopAfter: 2 });
  expect(resumed.map((event) => event.sequence)).toEqual([3, 4]);

  // Live delivery after reconnect: a new amendment arrives exactly once.
  const livePromise = readSseEvents({ lastEventId: 4, stopAfter: 1 });
  const amend = await fetch(
    `${BASE_URL}/api/projects/${projectId}/intent/amendments`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${sessionCookie.name}=${sessionCookie.value}`,
      },
      body: JSON.stringify({
        expectedVersion: 4,
        payload: { goal: "sse live delivery" },
        reason: "sse live check",
      }),
    },
  );
  expect(amend.status).toBe(201);
  const live = await livePromise;
  expect(live.map((event) => event.sequence)).toEqual([5]);
  expect(live[0]!.eventType).toBe("IntentAmended");
});
