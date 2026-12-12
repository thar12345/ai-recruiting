import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  moveRun,
  readChatUnread,
  readStartedRun,
  readWatch,
  readWatchFootprint,
  seedProposal,
  type ProposalFixture,
} from "./chat-proposal-fixture";
import { expectHydrated } from "./hydration";
import {
  exaCardRows,
  readRunRequirementId,
  settleExaScanRun,
} from "./sourcing-cards-fixture";
import { createTriageFixture } from "./triage-fixture";

const chatCopy = englishMessages.Product.Chat;
const job = chatCopy.job;
const proposal = chatCopy.proposal;
const home = chatCopy.shell.home;
const sidebarCopy = chatCopy.shell.sidebar;

const test = authenticatedTest.extend<{ chat: ChatFixture }>({
  chat: async ({ syntheticSession }, provide) => {
    const chat = await createChatFixture(syntheticSession);
    try {
      await provide(chat);
    } finally {
      await chat.dispose();
    }
  },
});

// A fixture activates the one chat prompt itself when none is active, and a
// search holds the Role it runs for, so these stories run one after another.
test.describe.configure({ mode: "serial" });

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

/** The status card of search `number`, named by its heading. */
function statusCard(page: Page, number: number) {
  return page.getByRole("group", {
    exact: true,
    name: job.headingNumbered.replace("{number, number}", String(number)),
  });
}

function step(page: Page, number: number, label: string) {
  return statusCard(page, number)
    .getByRole("list", { name: job.stepsLabel })
    .getByRole("listitem")
    .filter({ hasText: label });
}

function doneLine(count: number) {
  return job.end.done.replace(
    "{count, plural, one {# match} other {# matches}}",
    count === 1 ? "1 match" : `${String(count)} matches`,
  );
}

/**
 * An ended search shows its ending as a visible line and says it once through
 * the card's live region: both hold the same words.
 */
async function expectEnded(
  card: Locator,
  words: string | RegExp,
  timeout = 5_000,
): Promise<void> {
  await expect(card.locator('[data-slot="alert-description"]')).toContainText(
    words,
    { timeout },
  );
  await expect(card.locator('[data-slot="alert-description"]')).toBeVisible();
  await expect(card.getByRole("status")).toContainText(words, { timeout });
}

function sidebar(page: Page) {
  return page.getByRole("group", { name: sidebarCopy.chatsLabel });
}

/**
 * The sidebar row of one chat. The fixture gives the Member other unread chats,
 * so the dot is read on the row of the chat under test, never counted over the
 * whole list.
 */
function chatRow(page: Page, chatId: string) {
  return sidebar(page).locator(`a[href="/chat/${chatId}"]`);
}

/** At phone width the sidebar is a drawer: open it, as a Member would to see the dots. */
async function showSidebar(page: Page): Promise<void> {
  const toggle = page.getByRole("button", {
    name: englishMessages.Product.Shell.mobile.toggle,
  });
  if (!(await toggle.isVisible())) return;
  await expectHydrated(toggle);
  await toggle.click();
  await expect(
    page.getByRole("dialog", {
      name: englishMessages.Product.Shell.mobile.title,
    }),
  ).toBeVisible();
}

function waitingRegion(page: Page) {
  return page.getByRole("region", { name: home.waiting.heading });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Opens the proposal's chat and confirms it, leaving the search queued. */
async function confirmSearch(page: Page, seeded: ProposalFixture) {
  await page.goto(`/chat/${seeded.chatId}`);
  const confirm = page
    .getByRole("group", { name: proposal.sourcingSearch.heading })
    .getByRole("button", {
      exact: true,
      name: proposal.sourcingSearch.approve,
    });
  await expect(confirm).toBeVisible();
  await expectHydrated(confirm);
  await confirm.click();
}

test.describe("a search confirmed from a chat", () => {
  for (const viewport of viewports) {
    test(`shows a status card that advances without a reload at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const seeded = await seedProposal(chat, syntheticSession.ids.memberId);
      await confirmSearch(page, seeded);

      // Nothing runs a worker in this suite, so the search waits in the queue.
      await expect(step(page, 1, job.steps.queued)).toContainText(
        job.stepState.current,
      );
      const { runId } = await readStartedRun(chat, seeded.proposalId);
      expect(await readWatch(chat, runId)).toEqual({
        settled: false,
        state: "queued",
      });
      // A reload fires `load` again; a refresh of the page's data does not.
      let loads = 0;
      page.on("load", () => {
        loads += 1;
      });
      await expectNoHorizontalOverflow(page);

      await moveRun(chat, runId, { status: "running" });
      await expect(step(page, 1, job.steps.searching)).toContainText(
        job.stepState.current,
        { timeout: 15_000 },
      );
      await expect(step(page, 1, job.steps.queued)).toContainText(
        job.stepState.done,
      );

      await moveRun(chat, runId, { scannedCount: 40, status: "running" });
      await expect(
        step(page, 1, job.steps.reading.replace(/\{.*\}/u, "40 profiles")),
      ).toContainText(job.stepState.current, { timeout: 15_000 });
      await expectNoAccessibilityViolations({
        attachmentName: `chat-job-reading-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`job-reading-${viewport.name}.png`),
      });

      await moveRun(chat, runId, { scannedCount: 40, status: "evaluating" });
      await expect(step(page, 1, job.steps.judging)).toContainText(
        job.stepState.current,
        { timeout: 15_000 },
      );

      // Raw search totals without reviewable rows are not pack counts.
      await moveRun(chat, runId, {
        matchCount: 7,
        nearMissCount: 2,
        scannedCount: 40,
        status: "completed",
      });
      await expectEnded(statusCard(page, 1), doneLine(0), 15_000);
      await expect(
        statusCard(page, 1).getByRole("list", { name: job.stepsLabel }),
      ).toHaveCount(0);
      await expect(
        statusCard(page, 1).getByRole("link", { name: job.openCandidates }),
      ).toHaveAttribute("href", `/roles/${seeded.roleId}/candidates`);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-job-done-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`job-done-${viewport.name}.png`),
      });

      // The page was never reloaded, and the chat the Member watched settle is
      // read: the dot the settle raised is cleared by the open.
      expect(loads).toBe(0);
      await expect.poll(() => readChatUnread(chat, seeded.chatId)).toBe(false);
      await showSidebar(page);
      await expect(chatRow(page, seeded.chatId)).toBeVisible();
      await expect(chatRow(page, seeded.chatId)).not.toContainText(
        sidebarCopy.unread,
      );

      // A reload resumes from the database with the same card, and no polling.
      await page.reload();
      await expectEnded(statusCard(page, 1), doneLine(0));
    });
  }

  test("shows the dot and the pack on home after the tab was closed, and clears both on opening the chat", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    const seeded = await seedProposal(chat, syntheticSession.ids.memberId);
    await confirmSearch(page, seeded);
    await expect(step(page, 1, job.steps.queued)).toBeVisible();
    const { runId } = await readStartedRun(chat, seeded.proposalId);

    // The Member closes the tab; the search finishes through the real doors.
    const context = page.context();
    await page.close();
    await settleExaScanRun(runId, exaCardRows("Atlas", "match", 3), {
      requirementId: await readRunRequirementId(runId),
    });
    expect(await readWatch(chat, runId)).toEqual({
      settled: true,
      state: "done",
    });
    expect(await readChatUnread(chat, seeded.chatId)).toBe(true);

    const back = await context.newPage();
    await back.setViewportSize({ height: 900, width: 1280 });
    await back.goto("/chat");
    const box = back.getByRole("textbox", {
      name: chatCopy.shell.composer.label,
    });
    await expect(box).toBeVisible();
    await expectHydrated(box);

    await expect(chatRow(back, seeded.chatId)).toContainText(
      sidebarCopy.unread,
    );
    const pack = waitingRegion(back).getByRole("link", {
      name: home.waiting.pack.link
        .replace("{role}", seeded.roleTitle)
        .replace("{company}", seeded.companyName),
    });
    await expect(pack).toHaveAttribute("href", `/chat/${seeded.chatId}`);
    await expect(
      waitingRegion(back).getByText(/^Search 1 finished/u),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "chat-home-waiting-axe",
      page: back,
      testInfo,
    });
    await back.screenshot({
      path: testInfo.outputPath("home-waiting-desktop.png"),
    });

    await pack.click();
    await expectEnded(statusCard(back, 1), /^Done/u);
    // Opening the chat cleared the dot at once, though the layout still holds
    // the data it was rendered with.
    await expect(chatRow(back, seeded.chatId)).not.toContainText(
      sidebarCopy.unread,
    );
    expect(await readChatUnread(chat, seeded.chatId)).toBe(false);

    // The finished search's status card opens its pack in the side panel.
    const openPack = statusCard(back, 1).getByRole("button", {
      name: job.openPack,
    });
    await expectHydrated(openPack);
    await openPack.click();
    const packPanel = back.getByRole("complementary", {
      name: /^Run \d+ candidates$/u,
    });
    // At 1280 px the panel is narrow, so it shows the chosen candidate.
    await expect(
      packPanel.getByRole("heading", { level: 3, name: /^Atlas \d$/u }),
    ).toBeVisible();
    await packPanel.getByRole("button", { name: "Close" }).click();
    await expect(packPanel).toHaveCount(0);

    await back.getByRole("link", { name: sidebarCopy.newChat }).click();
    await expect(
      waitingRegion(back).getByText(home.waiting.empty),
    ).toBeVisible();
    await back.reload();
    await expect(chatRow(back, seeded.chatId)).toBeVisible();
    await expect(chatRow(back, seeded.chatId)).not.toContainText(
      sidebarCopy.unread,
    );
    await expect(
      waitingRegion(back).getByText(home.waiting.empty),
    ).toBeVisible();

    // The watch and the job note hold identifiers and tokens only.
    for (const text of await readWatchFootprint(chat, seeded.chatId)) {
      expect(text).not.toContain(seeded.roleTitle);
      expect(text).not.toContain(seeded.companyName);
      expect(text).not.toContain("Atlas");
    }
  });

  test("says Stopped in words when the search was stopped, and keeps it off home", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    const seeded = await seedProposal(chat, syntheticSession.ids.memberId);
    await confirmSearch(page, seeded);
    await expect(step(page, 1, job.steps.queued)).toBeVisible();
    const { runId } = await readStartedRun(chat, seeded.proposalId);

    await moveRun(chat, runId, { status: "cancelled" });

    await expectEnded(statusCard(page, 1), job.end.stopped, 15_000);
    expect(await readWatch(chat, runId)).toEqual({
      settled: true,
      state: "stopped",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-job-stopped-axe",
      page,
      testInfo,
    });

    await page.goto("/chat");
    await expect(
      waitingRegion(page).getByText(home.waiting.empty),
    ).toBeVisible();
  });

  test("says Failed with the reason in words when the search failed, and keeps it off home", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    const seeded = await seedProposal(chat, syntheticSession.ids.memberId);
    await confirmSearch(page, seeded);
    await expect(step(page, 1, job.steps.queued)).toBeVisible();
    const { runId } = await readStartedRun(chat, seeded.proposalId);

    await moveRun(chat, runId, {
      failureCode: "provider_timeout",
      status: "failed",
    });

    await expectEnded(
      statusCard(page, 1),
      job.end.failed.replace(
        "{reason}",
        englishMessages.Product.Role.sourcing.components.runStatus.failures
          .providerTimeout,
      ),
      15_000,
    );
    expect(await readWatch(chat, runId)).toEqual({
      settled: true,
      state: "failed",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-job-failed-axe",
      page,
      testInfo,
    });

    await page.goto("/chat");
    await expect(
      waitingRegion(page).getByText(home.waiting.empty),
    ).toBeVisible();
  });

  test("keeps the triage item off home while the triage gate is closed", async ({
    page,
    syntheticSession,
  }) => {
    // The Member has unread replies, and the production suite pins the inbox
    // gate off: no triage read is made and no item appears.
    const triage = await createTriageFixture(syntheticSession.ids.memberId);
    expect(triage.badgeCount).toBeGreaterThan(0);

    await page.goto("/chat");
    await expect(waitingRegion(page)).toBeVisible();
    await expect(
      waitingRegion(page).getByText(home.waiting.empty),
    ).toBeVisible();
    await expect(
      waitingRegion(page).getByRole("link", { name: /repl/u }),
    ).toHaveCount(0);
    const more = page.getByRole("button", { name: sidebarCopy.moreLabel });
    await expectHydrated(more);
    await more.click();
    const navigation = page.getByRole("navigation", {
      name: sidebarCopy.moreNavigationLabel,
    });
    await expect(navigation).toBeVisible();
    await expect(
      navigation.getByRole("link", { name: /^Triage\b/u }),
    ).toHaveCount(0);
  });
});
