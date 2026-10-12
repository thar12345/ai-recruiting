import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { openReviewStep, openSetupStep } from "./sourcing-review-locators";
import {
  bumpSourcingThreadLock,
  createSourcingChatThread,
  createSourcingFixture,
  readCandidacyFootprintByFullName,
  readNewestSourcingChatTurnJob,
  readSourcingThreads,
  seedSourcingStrategy,
  setCandidacyPipelineStateByFullName,
  settleQueuedSourcingRun,
  settleSourcingChatTurn,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const threads = sourcing.threads;

const oneFilterSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

const otherSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Head of Sales"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

const patOverlap: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Founding AE",
  fullName: "Pat Overlap",
  linkedinUrl: "https://www.linkedin.com/in/pat-overlap",
  providerRank: 1,
});

const noraNewcomer: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Notion",
  currentTitle: "Head of Sales",
  fullName: "Nora Newcomer",
  linkedinUrl: "https://www.linkedin.com/in/nora-newcomer",
  providerRank: 2,
});

function strip(page: Page): Locator {
  return page.getByRole("navigation", { name: threads.navLabel });
}

function tab(page: Page, title: string): Locator {
  return strip(page).getByRole("link", { name: title, exact: true });
}

function threadParam(page: Page): string | null {
  return new URL(page.url()).searchParams.get("thread");
}

async function approveCurrentChat(page: Page): Promise<void> {
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page
    .getByRole("button", { name: sourcing.run.run })
    .or(page.getByRole("button", { name: sourcing.run.runAgain }))
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

async function sendMessage(page: Page, message: string): Promise<void> {
  await page.getByLabel(sourcing.chat.inputLabel).fill(message);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.chat.send }).click();
  // The bubble is optimistic; a reload must wait for the stored turn.
  expect((await saved).ok()).toBe(true);
  await expect(
    page.getByRole("log", { name: sourcing.chat.transcriptLabel }),
  ).toContainText(message);
}

async function openTabMenu(page: Page, title: string): Promise<void> {
  await page
    .getByRole("button", {
      name: threads.menuLabel.replace("{title}", title),
    })
    .click();
}

/**
 * PRO-327. A Role's chats as browser-like tabs on the Sourcing tab: New chat,
 * switching, rename, close-as-archive with restore, `?thread=` as the URL's
 * own state, one active search per Role, and the overlap badge on a person
 * another chat already found. Runs against the production lane, where no
 * worker is running: a queued run or turn is settled through the same
 * worker-only doors the real workers call.
 */
test.describe("a Role's chats on the Sourcing tab", () => {
  test("opens a second chat, keeps the two apart, then closes and restores it", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      first.id,
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(tab(page, "Fintech SDRs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByText("Founding Account Executive").first(),
    ).toBeVisible();

    // New chat opens a blank chat and lands on it.
    await page.getByRole("button", { name: threads.new, exact: true }).click();
    await expect(page).toHaveURL(/[?&]thread=[0-9a-f-]{36}/u);
    const all = await readSourcingThreads(fixture.roleId);
    expect(all).toHaveLength(2);
    const second = all[1]!;
    expect(second.title).toBeNull();
    expect(threadParam(page)).toBe(second.id);
    await expect(tab(page, threads.untitled)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(tab(page, "Fintech SDRs")).not.toHaveAttribute("aria-current");

    // The blank chat has no strategy, no results and a Run that waits for an
    // approved strategy; the first chat's work is not shown in it.
    await expect(
      page.getByText(sourcing.chat.emptyState, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.strategy.filtersEmptyDescription, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.notApproved, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeDisabled();
    await expect(page.getByText("Founding Account Executive")).toHaveCount(0);
    await openReviewStep(page);
    await expect(
      page.getByText(sourcing.results.emptyTitle, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Founding Account Executive")).toHaveCount(0);
    await openSetupStep(page);

    // One click back to the first chat, with its strategy untouched.
    await tab(page, "Fintech SDRs").click();
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));
    await expect(
      page.getByText("Founding Account Executive").first(),
    ).toBeVisible();
    await expect(tab(page, "Fintech SDRs")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Back and Forward restore the chats the Member moved between.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(tab(page, threads.untitled)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));

    // Rename in place, and it survives a reload.
    await openTabMenu(page, "Fintech SDRs");
    await page.getByRole("menuitem", { name: threads.rename }).click();
    const field = page.getByRole("textbox", { name: threads.renameField });
    await expect(field).toBeFocused();
    await field.fill("Enterprise AEs");
    await field.press("Enter");
    await expect(tab(page, "Enterprise AEs")).toBeVisible();
    await page.reload();
    await expect(tab(page, "Enterprise AEs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect((await readSourcingThreads(fixture.roleId))[0]?.title).toBe(
      "Enterprise AEs",
    );

    // Closing the blank chat archives it and lands on the neighbour.
    await openTabMenu(page, threads.untitled);
    await page.getByRole("menuitem", { name: threads.close }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(threads.archiveDialog.description);
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(tab(page, threads.untitled)).toHaveCount(0);
    await expect(tab(page, "Enterprise AEs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();

    // The archived chat opens read-only from the Archived chats menu, with
    // Restore; restoring returns it to the strip.
    await page.getByRole("button", { name: "Archived chats (1)" }).click();
    await page
      .getByRole("menuitem", { name: new RegExp(threads.untitled, "u") })
      .click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(
      page.getByText(
        threads.archivedBanner.replace("{title}", threads.untitled),
      ),
    ).toBeVisible();
    await expect(page.getByLabel(sourcing.chat.inputLabel)).toBeDisabled();
    await expect(
      page.getByText(sourcing.chat.notEditableThreadArchived),
    ).toBeVisible();
    await page.getByRole("button", { name: threads.restore }).click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(tab(page, threads.untitled)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByLabel(sourcing.chat.inputLabel)).toBeEnabled();
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).toBeNull();
  });

  test("names a chat from its first message and refuses to close it while the agent is answering", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");
    const blank = await createSourcingChatThread(fixture.roleId);

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${blank.id}`);
    await expect(tab(page, threads.untitled)).toBeVisible();

    const message = "Find founding AEs who worked at Ramp and sell to finance";
    await sendMessage(page, message);
    await page.reload();
    // Work in flight is part of the tab's name, beside its full title.
    const answering = strip(page).getByRole("link", {
      name: threads.tabWorking.replace("{title}", message),
      exact: true,
    });
    await expect(answering).toHaveAttribute("aria-current", "page");
    expect((await readSourcingThreads(fixture.roleId))[1]?.title).toBe(message);

    // The agent has not answered: closing is refused, and nothing is cancelled.
    await openTabMenu(page, message);
    await page.getByRole("menuitem", { name: threads.close }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog.getByRole("alert")).toHaveText(
      threads.error.turnInFlight,
    );
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).toBeNull();

    // Once the turn settles, the same close goes through.
    const turn = await readNewestSourcingChatTurnJob(fixture.roleId);
    await settleSourcingChatTurn(
      turn.jobId,
      null,
      null,
      null,
      "Which part of finance do you mean?",
    );
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(tab(page, message)).toHaveCount(0);
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();
  });

  test("refuses to close a chat while its search is in flight", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const only = await createSourcingChatThread(fixture.roleId, "Fintech SDRs");
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      only.id,
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await approveCurrentChat(page);
    await requestRun(page);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();

    await openTabMenu(page, "Fintech SDRs");
    await page.getByRole("menuitem", { name: threads.close }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();

    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      threads.error.runActive,
    );
    expect(
      (await readSourcingThreads(fixture.roleId))[0]?.archivedAt,
    ).toBeNull();
  });

  test("blocks Run in another chat while a search runs, keeps chatting there, and frees it afterwards", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      first.id,
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      otherSpec,
      "Current title includes Head of Sales",
      "No ranking criteria yet.",
      second.id,
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await approveCurrentChat(page);
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeEnabled();

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await approveCurrentChat(page);
    await requestRun(page);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();

    // The other chat's Run waits and says whose search it is, with a link.
    await tab(page, "NYC sellers").click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeDisabled();
    const note = page.getByText(/A search is running in/u);
    await expect(note).toContainText("“Fintech SDRs”");
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toHaveAccessibleDescription(/A search is running in “Fintech SDRs”/u);
    // Approval in this chat is its own: Undo is not held by the other chat.
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeEnabled();

    // Chatting still works while the other chat's search runs.
    await sendMessage(page, "Also look at heads of sales");

    // The link in the reason goes to the chat that owns the search.
    await page.getByRole("link", { name: "“Fintech SDRs”" }).first().click();
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));

    // When that search ends, the other chat's Run is available again.
    await settleQueuedSourcingRun(fixture.roleId, [patOverlap]);
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeEnabled();
    await expect(page.getByText(/A search is running in/u)).toHaveCount(0);
  });

  test("shows a notice for an unknown chat, and a run from another chat is not shown", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      first.id,
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await approveCurrentChat(page);
    await requestRun(page);
    const run = await settleQueuedSourcingRun(fixture.roleId, [patOverlap]);

    // An id that is not this Role's reads the default chat, with a notice.
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );
    await expect(page.getByText(threads.notFound)).toBeVisible();
    await expect(strip(page).locator('[aria-current="page"]')).toHaveCount(1);
    await page.getByRole("button", { name: threads.dismissNotice }).click();
    await expect(page.getByText(threads.notFound)).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=not-a-chat`);
    await expect(page.getByText(threads.notFound)).toBeVisible();

    // A run pinned for one chat does not appear under another.
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=${second.id}&run=${run.runId}`,
    );
    await expect(
      page.getByText(sourcing.results.emptyTitle, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Pat Overlap", { exact: true })).toHaveCount(0);

    // The same run shows under the chat that ran it.
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=${first.id}&run=${run.runId}`,
    );
    await expect(page.getByText("Pat Overlap", { exact: true })).toBeVisible();
  });

  test("shows a stale rename as a conflict that leaves the winner in place", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const only = await createSourcingChatThread(fixture.roleId, "Fintech SDRs");

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openTabMenu(page, "Fintech SDRs");
    await page.getByRole("menuitem", { name: threads.rename }).click();
    await bumpSourcingThreadLock(only.id);
    const field = page.getByRole("textbox", { name: threads.renameField });
    await field.fill("Too late");
    await field.press("Enter");

    await expect(strip(page).getByRole("alert")).toHaveText(
      threads.error.conflict,
    );
    expect((await readSourcingThreads(fixture.roleId))[0]?.title).toBe(
      "Fintech SDRs",
    );
  });

  test("is operable by keyboard alone", async ({ page, syntheticSession }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await tab(page, "Fintech SDRs").focus();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", {
        name: threads.menuLabel.replace("{title}", "Fintech SDRs"),
      }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(tab(page, "NYC sellers")).toBeFocused();

    // Enter opens the focused chat.
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(tab(page, "NYC sellers")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // The tab's menu opens and runs from the keyboard; Escape cancels a rename
    // and focus returns to the menu button.
    const menuButton = page.getByRole("button", {
      name: threads.menuLabel.replace("{title}", "NYC sellers"),
    });
    await menuButton.focus();
    await page.keyboard.press("Enter");
    // Opened from the keyboard, the menu focuses its first item, Rename.
    await expect(
      page.getByRole("menuitem", { name: threads.rename }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: threads.close }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    const field = page.getByRole("textbox", { name: threads.renameField });
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    expect((await readSourcingThreads(fixture.roleId))[1]?.title).toBe(
      "NYC sellers",
    );
  });
});

test.describe("the chat strip at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("scrolls inside its own region with a long title and no page overflow, and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(
      fixture.roleId,
      "Founding account executives who sold into finance teams at growth-stage fintechs",
    );
    for (const title of [
      "NYC sellers",
      "Series C SDRs",
      "Heads of sales",
      "Enterprise AEs",
    ]) {
      await createSourcingChatThread(fixture.roleId, title);
    }

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(strip(page).getByRole("link")).toHaveCount(5);
    await expect(
      page.getByRole("button", { name: threads.new, exact: true }),
    ).toBeVisible();

    const overflow = await page.evaluate(() => ({
      page:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
      strip: (() => {
        const list = document.querySelector<HTMLElement>(
          '[data-slot="sourcing-threads"] nav ul',
        );
        return list === null ? null : list.scrollWidth > list.clientWidth;
      })(),
    }));
    expect(overflow.page).toBe(false);
    expect(overflow.strip).toBe(true);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-threads-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the chat strip in dark mode", () => {
  test("renders the strip, a read-only archived chat and the notice without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openTabMenu(page, "NYC sellers");
    await page.getByRole("menuitem", { name: threads.close }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    // The page behind a modal is hidden from the accessibility tree, so wait
    // for the dialog to leave before reading the strip.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tab(page, "NYC sellers")).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await expect(
      page.getByRole("button", { name: threads.restore }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-threads-dark-mode-axe-results",
      page,
      testInfo,
    });

    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );
    await expect(page.getByText(threads.notFound)).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-threads-dark-mode-notice-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("a person another chat already found", () => {
  test("reads Also in the chat, links there, offers no review action and leaves the decision alone", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      first.id,
    );
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      otherSpec,
      "Current title includes Head of Sales",
      "No ranking criteria yet.",
      second.id,
    );

    // The first chat finds Pat; Pat is approved from its review.
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await approveCurrentChat(page);
    await requestRun(page);
    const firstRun = await settleQueuedSourcingRun(fixture.roleId, [
      patOverlap,
    ]);
    await setCandidacyPipelineStateByFullName(
      fixture.roleId,
      "Pat Overlap",
      "cpl_approved",
    );

    // The second chat finds Pat again, and someone new.
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await approveCurrentChat(page);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [patOverlap, noraNewcomer]);
    await page.reload();
    await openReviewStep(page);

    const patRow = page.getByRole("row").filter({ hasText: "Pat Overlap" });
    await expect(patRow).toContainText("Also in “Fintech SDRs” · Approved");
    await expect(patRow.getByRole("button")).toHaveCount(0);
    const link = patRow.getByRole("link", { name: "“Fintech SDRs”" });
    await expect(link).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/sourcing?thread=${first.id}&run=${firstRun.runId}`,
    );
    const noraRow = page.getByRole("row").filter({ hasText: "Nora Newcomer" });
    await expect(noraRow).toContainText(sourcing.results.status.eligible);

    // The decision stayed the Candidacy's: one Candidacy, still approved,
    // and the second chat added a row but no second Candidacy.
    const footprint = await readCandidacyFootprintByFullName(
      fixture.roleId,
      "Pat Overlap",
    );
    expect(footprint.candidacies).toBe(1);
    expect(footprint.state).toBe("cpl_approved");
    expect(
      footprint.results.map((row) => `${row.eligibility}:${row.strategyId}`),
    ).toEqual([`eligible:${first.id}`, `duplicate:${second.id}`]);

    // The link opens the run that found Pat, in the chat that ran it.
    await link.click();
    await expect(page).toHaveURL(
      new RegExp(
        `thread=${first.id}.*run=${firstRun.runId}|run=${firstRun.runId}.*thread=${first.id}`,
        "u",
      ),
    );
    await expect(tab(page, "Fintech SDRs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByRole("row").filter({ hasText: "Pat Overlap" }),
    ).toContainText(sourcing.results.status.eligible);

    // A later root run of the same chat reads the earlier run by number.
    await openSetupStep(page);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [patOverlap]);
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await openReviewStep(page);
    await expect(
      page.getByRole("row").filter({ hasText: "Pat Overlap" }),
    ).toContainText("Also in Run 1 · Approved");
    expect(
      (await readCandidacyFootprintByFullName(fixture.roleId, "Pat Overlap"))
        .candidacies,
    ).toBe(1);
  });
});
