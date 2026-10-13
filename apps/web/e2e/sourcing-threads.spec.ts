import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  chatMenuItem,
  chatMenuTrigger,
  chatSelector,
  closeChatMenu,
  expectMenuMarksViewed,
  expectViewedChat,
  openChat,
  openChatMenu,
} from "./sourcing-chat-locators";
import {
  candidateItem,
  openCandidate,
  openReviewStep,
  openSetupStep,
  undecidedEligibleStatus,
  sourcingWorkspace,
} from "./sourcing-review-locators";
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
    .getByRole("button", { name: sourcing.footer.runSearch })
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

function optionsButton(page: Page, title: string): Locator {
  return page.getByRole("button", {
    name: threads.menuLabel.replace("{title}", title),
  });
}

async function openOptionsMenu(page: Page, title: string): Promise<void> {
  await optionsButton(page, title).click();
}

/**
 * PRO-327. A Role's chats on the Sourcing tab, chosen from the chat selector
 * (PRO-366): New chat, switching, rename, close-as-archive with restore,
 * `?thread=` as the URL's own state, one active search per Role, and the
 * overlap badge on a person another chat already found. Runs against the production lane, where no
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
    await expectViewedChat(page, "Fintech SDRs");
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
    await expectViewedChat(page, threads.untitled);
    await expectMenuMarksViewed(page, threads.untitled);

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
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeDisabled();
    await expect(page.getByText("Founding Account Executive")).toHaveCount(0);
    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(sourcing.results.emptyTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("Founding Account Executive")).toHaveCount(0);
    await openSetupStep(page);

    // One click back to the first chat, with its strategy untouched.
    await openChat(page, "Fintech SDRs");
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));
    await expect(
      page.getByText("Founding Account Executive").first(),
    ).toBeVisible();
    await expectViewedChat(page, "Fintech SDRs");

    // Back and Forward restore the chats the Member moved between.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, threads.untitled);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));

    // Rename in place, and it survives a reload.
    await openOptionsMenu(page, "Fintech SDRs");
    await page.getByRole("menuitem", { name: threads.rename }).click();
    const field = page.getByRole("textbox", { name: threads.renameField });
    await expect(field).toBeFocused();
    await field.fill("Enterprise AEs");
    await field.press("Enter");
    await expectViewedChat(page, "Enterprise AEs");
    await expect(optionsButton(page, "Enterprise AEs")).toBeFocused();
    await page.reload();
    await expectViewedChat(page, "Enterprise AEs");
    expect((await readSourcingThreads(fixture.roleId))[0]?.title).toBe(
      "Enterprise AEs",
    );

    // Closing the blank chat archives it and lands on the neighbour. Only the
    // viewed chat has an options menu, so the blank chat is opened first.
    await openChat(page, threads.untitled);
    await expectViewedChat(page, threads.untitled);
    await openOptionsMenu(page, threads.untitled);
    await page.getByRole("menuitem", { name: threads.close }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(threads.archiveDialog.description);
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog).toHaveCount(0);
    await expectViewedChat(page, "Enterprise AEs");
    await openChatMenu(page);
    await expect(chatMenuItem(page, threads.untitled)).toHaveCount(0);
    await closeChatMenu(page);
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();

    // The archived chat opens read-only from the Archived chats group of the
    // chat menu, with Restore; restoring returns it to the open chats.
    await openChatMenu(page);
    await page
      .getByRole("group", { name: threads.archivedMenuHeading })
      .getByRole("menuitem", { name: new RegExp(threads.untitled, "u") })
      .click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, threads.untitled);
    await expect(chatMenuTrigger(page)).toContainText(threads.archivedBadge);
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
    await expect(chatMenuTrigger(page)).not.toContainText(
      threads.archivedBadge,
    );
    await expectMenuMarksViewed(page, threads.untitled);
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
    await expectViewedChat(page, threads.untitled);

    const message = "Find founding AEs who worked at Ramp and sell to finance";
    await sendMessage(page, message);
    await page.reload();
    // Work in flight is part of the chat's name, beside its full title, on
    // the trigger and on its item in the menu.
    const answering = threads.tabWorking.replace("{title}", message);
    await expectViewedChat(page, answering);
    await openChatMenu(page);
    await expect(chatMenuItem(page, answering)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await closeChatMenu(page);
    expect((await readSourcingThreads(fixture.roleId))[1]?.title).toBe(message);

    // The agent has not answered: closing is refused, and nothing is cancelled.
    await openOptionsMenu(page, message);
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
    await expectViewedChat(page, "Fintech SDRs");
    await openChatMenu(page);
    await expect(chatMenuItem(page, message)).toHaveCount(0);
    await closeChatMenu(page);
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

    await openOptionsMenu(page, "Fintech SDRs");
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
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeEnabled();

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await approveCurrentChat(page);
    await requestRun(page);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();

    // The other chat's Run waits and says whose search it is, with a link.
    await openChat(page, "NYC sellers");
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeDisabled();
    const note = page.getByText(/A search is running in/u);
    await expect(note).toContainText("“Fintech SDRs”");
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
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
      page.getByRole("button", { name: sourcing.footer.runSearch }),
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
    await expect(
      (await sourcingWorkspace(page)).getByText(threads.notFound),
    ).toBeVisible();
    await openChatMenu(page);
    await expect(
      page.locator('[role="menuitem"][aria-current="page"]'),
    ).toHaveCount(1);
    await closeChatMenu(page);
    await page.getByRole("button", { name: threads.dismissNotice }).click();
    await expect(page.getByText(threads.notFound)).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=not-a-chat`);
    await expect(
      (await sourcingWorkspace(page)).getByText(threads.notFound),
    ).toBeVisible();

    // A run pinned for one chat does not appear under another.
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=${second.id}&run=${run.runId}`,
    );
    await expect(
      (await sourcingWorkspace(page)).getByText(sourcing.results.emptyTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("Pat Overlap", { exact: true })).toHaveCount(0);

    // The same run shows under the chat that ran it.
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=${first.id}&run=${run.runId}`,
    );
    await expect(candidateItem(page, "Pat Overlap")).toBeVisible();
  });

  test("shows a stale rename as a conflict that leaves the winner in place", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const only = await createSourcingChatThread(fixture.roleId, "Fintech SDRs");

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openOptionsMenu(page, "Fintech SDRs");
    await page.getByRole("menuitem", { name: threads.rename }).click();
    await bumpSourcingThreadLock(only.id);
    const field = page.getByRole("textbox", { name: threads.renameField });
    await field.fill("Too late");
    await field.press("Enter");

    await expect(chatSelector(page).getByRole("alert")).toHaveText(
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
    await expectViewedChat(page, "Fintech SDRs");

    // Enter opens the chat menu on its first chat; the arrow keys move
    // through the chats and Enter opens the one focused.
    const trigger = chatMenuTrigger(page);
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(chatMenuItem(page, "Fintech SDRs")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(chatMenuItem(page, "NYC sellers")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, "NYC sellers");

    // Choosing a chat leaves focus on the trigger, which Tab then takes to the
    // options button and New chat.
    await expect(trigger).toBeFocused();
    const menuButton = optionsButton(page, "NYC sellers");
    await page.keyboard.press("Tab");
    await expect(menuButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      chatSelector(page).getByRole("button", {
        name: threads.new,
        exact: true,
      }),
    ).toBeFocused();

    // The options menu opens and runs from the keyboard; Escape cancels a
    // rename and focus returns to the options button.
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

    // Close chat opens its dialog from the keyboard; Escape leaves it and
    // focus returns to the options button.
    const dialog = page.getByRole("dialog");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("menuitem", { name: threads.rename }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: threads.close }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menuButton).toBeFocused();

    // Tab reaches the confirm button, and Enter closes the chat onto its
    // neighbour.
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("menuitem", { name: threads.rename }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: threads.close }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole("button", {
      name: threads.archiveDialog.confirm,
    });
    for (let tabs = 0; tabs < 4; tabs += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));
    await expectViewedChat(page, "Fintech SDRs");
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();
  });
});

const longTitle =
  "Founding account executives who sold into finance teams at growth-stage fintechs";

test.describe("the chat selector at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("truncates a long title with no page overflow, lists every chat in its menu, and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const long = await createSourcingChatThread(fixture.roleId, longTitle);
    for (const title of [
      "NYC sellers",
      "Series C SDRs",
      "Heads of sales",
      "Enterprise AEs",
    ]) {
      await createSourcingChatThread(fixture.roleId, title);
    }

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${long.id}`);
    const trigger = chatMenuTrigger(page);
    await expect(trigger).toBeVisible();
    const newChat = chatSelector(page).getByRole("button", {
      name: threads.new,
      exact: true,
    });
    await expect(newChat).toBeVisible();

    const pageOverflows = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(pageOverflows).toBe(false);
    const titleTruncated = await trigger
      .locator(".truncate")
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(titleTruncated).toBe(true);
    for (const control of [trigger, optionsButton(page, longTitle), newChat]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }

    await openChatMenu(page);
    await expect(page.getByRole("menuitem")).toHaveCount(5);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-selector-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the chat selector in dark mode", () => {
  test("renders the selector, a read-only archived chat and the notice without contrast violations", async ({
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
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await openOptionsMenu(page, "NYC sellers");
    await page.getByRole("menuitem", { name: threads.close }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    // The page behind a modal is hidden from the accessibility tree, so wait
    // for the dialog to leave before reading the selector.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectViewedChat(page, "Fintech SDRs");

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await expect(
      page.getByRole("button", { name: threads.restore }),
    ).toBeVisible();
    await openChatMenu(page);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-selector-dark-mode-axe-results",
      page,
      testInfo,
    });
    await closeChatMenu(page);

    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );
    await expect(
      (await sourcingWorkspace(page)).getByText(threads.notFound),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-selector-dark-mode-notice-axe-results",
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

    // The list row reads the words; the link is in the pane, because the row
    // is itself the button.
    await expect(candidateItem(page, "Pat Overlap")).toContainText(
      "Also in “Fintech SDRs” · Approved",
    );
    const patPane = await openCandidate(page, "Pat Overlap");
    // Previous and Next only move the selection; no decision is offered.
    await expect(
      patPane.getByRole("button", { name: sourcing.review.approveAndNext }),
    ).toHaveCount(0);
    await expect(
      patPane.getByRole("button", {
        name: englishMessages.Product.rejection.trigger,
      }),
    ).toHaveCount(0);
    const link = patPane.getByRole("link", { name: "“Fintech SDRs”" });
    await expect(link).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/sourcing?thread=${first.id}&run=${firstRun.runId}`,
    );
    await expect(candidateItem(page, "Nora Newcomer")).toContainText(
      undecidedEligibleStatus,
    );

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
    await expectViewedChat(page, "Fintech SDRs");
    // The fixture moved the Candidacy directly, so this run's own review row
    // is still undecided.
    await expect(candidateItem(page, "Pat Overlap")).toContainText(
      undecidedEligibleStatus,
    );

    // A later root run of the same chat reads the earlier run by number.
    await openSetupStep(page);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [patOverlap]);
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await openReviewStep(page);
    await expect(candidateItem(page, "Pat Overlap")).toContainText(
      "Also in Run 1 · Approved",
    );
    expect(
      (await readCandidacyFootprintByFullName(fixture.roleId, "Pat Overlap"))
        .candidacies,
    ).toBe(1);
  });
});
