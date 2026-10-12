import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  expectReviewProgress,
  openReviewStep,
  reviewRunPicker,
} from "./sourcing-review-locators";
import {
  createSourcingChatThread,
  createSourcingFixture,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const threads = sourcing.threads;
const spec = Object.freeze({
  filters: Object.freeze([
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Engineer"]),
    },
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

async function requestRun(page: Page, buttonName: string): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  expect((await actionResponse).ok()).toBe(true);
}

/** The old review route, which now only redirects (D19). */
function legacyReviewRoute(roleId: string, query: URLSearchParams): string {
  return `/roles/${roleId}/review` + `?${query.toString()}`;
}

/** Another `prefix` is another set of people: a person two chats both find
 * would read as already decided in the later one. */
function candidateRows(
  count: number,
  prefix = "pro-332",
): SourcingRunResultFixtureRow[] {
  return Array.from({ length: count }, (_, index) => ({
    currentCompanyName: "Acme",
    currentTitle: "Engineer",
    fullName: `Candidate ${index + 1}`,
    headline: "Saved provider headline",
    linkedinUrl: `https://www.linkedin.com/in/${prefix}-${index + 1}`,
    providerRank: index + 1,
  }));
}

function chatTab(page: Page, title: string) {
  return page
    .getByRole("navigation", { name: threads.navLabel })
    .getByRole("link", { name: title, exact: true });
}

/** A chat of its own with an approved strategy and one completed run of
 * `rowCount` people, none decided. */
async function chatWithCompletedRun(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
  title: string,
  rowCount: number,
  prefix: string,
) {
  const thread = await createSourcingChatThread(fixture.roleId, title);
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    spec,
    "Engineer",
    "No ranking criteria yet.",
    thread.id,
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${thread.id}`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page, sourcing.run.run);
  const run = await settleQueuedSourcingRun(
    fixture.roleId,
    candidateRows(rowCount, prefix),
  );
  return { runId: run.runId, threadId: thread.id };
}

async function completedRun(page: Page, memberId: string, rowCount: number) {
  const fixture = await createSourcingFixture(memberId);
  const strategy = await seedSourcingStrategy(
    fixture.roleId,
    memberId,
    spec,
    "Engineer",
    "No ranking criteria yet.",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page, sourcing.run.run);
  const run = await settleQueuedSourcingRun(
    fixture.roleId,
    candidateRows(rowCount),
  );
  return {
    roleId: fixture.roleId,
    runId: run.runId,
    strategyId: strategy.strategyId,
  };
}

test("picks an unfinished run from the run picker and opens it on Review", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  const fintech = await chatWithCompletedRun(
    page,
    fixture,
    "Fintech ICs",
    3,
    "pro-365-a",
  );
  const sellers = await chatWithCompletedRun(
    page,
    fixture,
    "NYC sellers",
    2,
    "pro-365-b",
  );
  const { roleId } = fixture;
  const sendToOutreach = page.getByRole("link", {
    name: /^Send \d+ to Outreach$/u,
  });

  // The newest chat's run has people to decide, so the tab opens on Review
  // with the run picker above the candidates.
  await page.goto(`/roles/${roleId}/sourcing?thread=${sellers.threadId}`);
  await openReviewStep(page);
  await expect(chatTab(page, "NYC sellers")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(reviewRunPicker(page)).toHaveText(/^Run 2 · .+ · 2 undecided$/u);
  await expect(sendToOutreach).toHaveCount(0);

  // The run on screen comes first, then the Role's other unfinished runs,
  // each named for its chat when it is another one.
  await reviewRunPicker(page).click();
  const items = page.getByRole("menuitem");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toHaveText(/^Run 2 · .+ · 2 undecided$/u);
  await expect(items.first()).toHaveAttribute("aria-current", "true");
  const otherChatRun = items.nth(1);
  await expect(otherChatRun).toHaveText(
    /^Run 1 · .+ · 3 undecided · Chat: Fintech ICs$/u,
  );
  const fintechHref = `/roles/${roleId}/sourcing?step=review&thread=${fintech.threadId}&run=${fintech.runId}`;
  await expect(otherChatRun).toHaveAttribute("href", fintechHref);

  // Choosing it switches both the chat and the run.
  await otherChatRun.click();
  await expect(page).toHaveURL(fintechHref);
  await expect(chatTab(page, "Fintech ICs")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(chatTab(page, "NYC sellers")).not.toHaveAttribute(
    "aria-current",
  );
  await expect(reviewRunPicker(page)).toHaveText(/^Run 1 · .+ · 3 undecided$/u);
  await expect(
    page.getByRole("button", { name: decision.approve }),
  ).toHaveCount(3);

  await approveCandidate(
    page,
    page.getByRole("button", { name: decision.approve }).first(),
  );
  await expectReviewProgress(page, { undecided: 2, ready: 1 });
  await expect(sendToOutreach).toHaveAttribute(
    "href",
    `/roles/${roleId}/outreach`,
  );

  // The picker reads stored truth, not the page's own counts: the run on
  // screen is listed once, and the other chat's run keeps its own count.
  await page.reload();
  await expectReviewProgress(page, { undecided: 2, ready: 1 });
  await reviewRunPicker(page).click();
  await expect(items).toHaveCount(2);
  await expect(items.first()).toHaveText(/^Run 1 · .+ · 2 undecided$/u);
  await expect(items.nth(1)).toHaveText(
    /^Run 2 · .+ · 2 undecided · Chat: NYC sellers$/u,
  );
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);

  await page.setViewportSize({ width: 320, height: 800 });
  await expect(reviewRunPicker(page)).toBeVisible();
  await expectNoAccessibilityViolations({
    attachmentName: "sourcing-unfinished-reviews-mobile-axe-results",
    page,
    testInfo,
  });
});

test("redirects an old review bookmark onto the run's results", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(120_000);
  const { roleId, runId, strategyId } = await completedRun(
    page,
    syntheticSession.ids.memberId,
    1,
  );

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({
        run: runId.toUpperCase(),
        pass: "skipped",
        candidate: randomUUID(),
        after: randomUUID(),
      }),
    ),
  );
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);
  await openReviewStep(page);
  await expectReviewProgress(page, { undecided: 1, ready: 0 });

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({ run: runId, thread: strategyId }),
    ),
  );
  await expect(page).toHaveURL(
    `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}`,
  );

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({ run: runId, thread: "not-a-chat" }),
    ),
  );
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);

  await page.goto(
    legacyReviewRoute(roleId, new URLSearchParams({ run: "not-a-run" })),
  );
  // No run names the results here, so the tab opens on the step its data
  // picks, Review for a run with candidates left, and pins it in the URL.
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?step=review`);

  await page.goto(`/roles/${roleId}/review`);
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?step=review`);
});
