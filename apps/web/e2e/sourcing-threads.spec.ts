import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { approvalTags, approveCandidate } from "./candidate-decision";
import { expectHydrated } from "./hydration";
import { seedExaCardsChat, type ExaCardRow } from "./sourcing-cards-fixture";
import {
  approvedText,
  candidateCard,
  cardsRegion,
  matchesHeading,
  matchesList,
} from "./sourcing-cards-locators";
import { readCandidateApprovalFootprint } from "./sourcing-fixture";
import {
  chatLink,
  chatList,
  chatOptionsButton,
  composer,
  drawerStrip,
  expectViewedChat,
  hasHorizontalOverflow,
  newPersonaButton,
  openChat,
  runningChatLink,
  sendMessage,
  sourcingWorkspace,
  transcript,
} from "./sourcing-chat-locators";
import {
  bumpSourcingThreadLock,
  createSourcingChatThread,
  createSourcingFixture,
  readNewestSourcingChatTurnJob,
  readSourcingThreads,
  seedActiveSourcingRun,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  settleSourcingChatTurnV6,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const threads = sourcing.threads;
const chat = sourcing.chat;
const decision = sourcing.results.decision;

/** A strategy the previous release saved. It is only here to give a chat a
 * search to own: no web surface starts one any more. */
const crustEraSpec = Object.freeze({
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

function threadParam(page: Page): string | null {
  return new URL(page.url()).searchParams.get("thread");
}

/** The archived group of the list, below its divider. */
function archivedGroup(page: Page) {
  return chatList(page).getByRole("region", {
    exact: true,
    name: threads.archivedHeading,
  });
}

/** A chat whose first answer has settled, so the chat shows something of its
 * own that another chat does not. */
async function chatWithReply(
  fixture: Readonly<{ companyId: string; memberId: string; roleId: string }>,
  title: string,
  question: string,
  reply: string,
) {
  const thread = await createSourcingChatThread(fixture.roleId, title);
  const turn = await seedSourcingChatTurn(
    fixture.roleId,
    fixture.companyId,
    fixture.memberId,
    question,
    thread.id,
  );
  await settleSourcingChatTurnV6(turn.jobId, {
    agentReply: reply,
    components: [],
  });
  return thread;
}

/**
 * PRO-327, PRO-486. A Role's chats on the Sourcing tab, chosen from the chat
 * list: New persona, switching, rename, close-as-archive with restore,
 * `?thread=` as the URL's own state, and a working indicator on a chat with a
 * turn or a search in flight. Runs against the production lane, where no worker
 * is running: a queued turn is settled through the same worker-only doors the
 * real worker calls.
 */
test.describe("a Role's chats on the Sourcing tab", () => {
  test("opens a second persona, keeps the two apart, then closes and restores it", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await chatWithReply(
      fixture,
      "Fintech SDRs",
      "Find fintech SDRs",
      "These are the fintech SDRs I would start with.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expectViewedChat(page, "Fintech SDRs");
    await expect(
      transcript(page).getByText(
        "These are the fintech SDRs I would start with.",
        { exact: true },
      ),
    ).toBeVisible();

    // New persona opens a blank chat, lands on it and focuses its composer.
    // The button is server-rendered; until it hydrates the click does nothing.
    await expectHydrated(newPersonaButton(page));
    await newPersonaButton(page).click();
    await expect(page).toHaveURL(/[?&]thread=[0-9a-f-]{36}/u);
    const all = await readSourcingThreads(fixture.roleId);
    expect(all).toHaveLength(2);
    const second = all[1]!;
    expect(second.title).toBeNull();
    expect(threadParam(page)).toBe(second.id);
    await expectViewedChat(page, threads.untitled);
    await expect(composer(page)).toBeFocused();

    // The blank chat shows the empty state, not the first chat's work.
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("These are the fintech SDRs I would start with."),
    ).toHaveCount(0);

    // One click back to the first chat, with its transcript untouched.
    await openChat(page, "Fintech SDRs");
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));
    await expect(
      transcript(page).getByText(
        "These are the fintech SDRs I would start with.",
        { exact: true },
      ),
    ).toBeVisible();

    // Back and Forward restore the chats the Member moved between.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, threads.untitled);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`thread=${first.id}`, "u"));
    await expectViewedChat(page, "Fintech SDRs");

    // Rename in place, and it survives a reload.
    await chatOptionsButton(page, "Fintech SDRs").click();
    await page.getByRole("menuitem", { name: threads.rename }).click();
    const field = page.getByRole("textbox", { name: threads.renameField });
    await expect(field).toBeFocused();
    await field.fill("Enterprise AEs");
    await field.press("Enter");
    await expectViewedChat(page, "Enterprise AEs");
    await expect(chatOptionsButton(page, "Enterprise AEs")).toBeFocused();
    await page.reload();
    await expectViewedChat(page, "Enterprise AEs");
    expect((await readSourcingThreads(fixture.roleId))[0]?.title).toBe(
      "Enterprise AEs",
    );

    // Closing the blank chat archives it and stays on the chat in view.
    await expectHydrated(chatOptionsButton(page, threads.untitled));
    await chatOptionsButton(page, threads.untitled).click();
    await page.getByRole("menuitem", { name: threads.close }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(threads.archiveDialog.description);
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog).toHaveCount(0);
    await expectViewedChat(page, "Enterprise AEs");
    await expect(chatLink(page, threads.untitled)).toHaveCount(0);
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();

    // The archived chat sits below the divider and opens read-only, with
    // Restore; restoring returns it to the open chats.
    await archivedGroup(page)
      .getByRole("link", { name: new RegExp(threads.untitled, "u") })
      .click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expect(composer(page)).toBeDisabled();
    await expect(page.getByText(chat.notEditableThreadArchived)).toBeVisible();
    await archivedGroup(page)
      .getByRole("button", {
        name: threads.restoreChat.replace("{title}", threads.untitled),
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, threads.untitled);
    await expect(archivedGroup(page)).toHaveCount(0);
    await expect(composer(page)).toBeEnabled();
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).toBeNull();
  });

  test("names a chat from its first message, shows it working, and refuses to close it while the agent is answering", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");
    const blank = await createSourcingChatThread(fixture.roleId);

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${blank.id}`);
    await expectViewedChat(page, threads.untitled);

    const message = "Find founding AEs who worked at Ramp and sell to finance";
    await sendMessage(page, fixture.roleId, message);
    await page.reload();
    // Work in flight is part of the chat's name, beside its full title.
    await expect(runningChatLink(page, message)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      runningChatLink(page, message).locator(".animate-spin"),
    ).toBeVisible();
    expect((await readSourcingThreads(fixture.roleId))[1]?.title).toBe(message);

    // The agent has not answered: closing is refused, and nothing is cancelled.
    await expectHydrated(chatOptionsButton(page, message));
    await chatOptionsButton(page, message).click();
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
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "Which part of finance do you mean?",
      components: [],
    });
    await dialog
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    await expect(dialog).toHaveCount(0);
    await expectViewedChat(page, "Fintech SDRs");
    await expect(chatLink(page, message)).toHaveCount(0);
    expect(
      (await readSourcingThreads(fixture.roleId))[1]?.archivedAt,
    ).not.toBeNull();
  });

  test("shows the chat that owns the Role's search as working, refuses to close it, and leaves the others open for chatting", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const searching = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    const other = await createSourcingChatThread(fixture.roleId, "NYC sellers");
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      searching.id,
    );
    await seedActiveSourcingRun(
      fixture.roleId,
      fixture.memberId,
      searching.id,
      "queued",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${other.id}`);
    await expectViewedChat(page, "NYC sellers");
    await expect(runningChatLink(page, "Fintech SDRs")).toBeVisible();
    await expect(
      chatLink(page, "NYC sellers").locator(".animate-spin"),
    ).toHaveCount(0);
    // Chatting elsewhere is not blocked by another chat's search.
    await expect(composer(page)).toBeEnabled();

    // A search in flight keeps its chat from closing.
    await expectHydrated(chatOptionsButton(page, "Fintech SDRs"));
    await chatOptionsButton(page, "Fintech SDRs").click();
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

  test("disables New persona at the open-chat limit and says why", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    for (let count = 1; count <= 10; count += 1) {
      await createSourcingChatThread(fixture.roleId, `Persona ${count}`);
    }

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(newPersonaButton(page)).toBeDisabled();
    await expect(
      page.getByText(threads.limitReached.replace("{count, number}", "10")),
    ).toBeVisible();
    await expect(chatList(page).getByRole("link")).toHaveCount(10);
  });

  test("shows a notice for an unknown chat and the most recent chat instead", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");

    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );

    await expect(
      (await sourcingWorkspace(page)).getByText(threads.notFound),
    ).toBeVisible();
    await expectViewedChat(page, "Fintech SDRs");
    await page.getByRole("button", { name: threads.dismissNotice }).click();
    await expect(page.getByText(threads.notFound)).toHaveCount(0);
  });

  test("shows a stale rename as a conflict that leaves the winner in place", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const only = await createSourcingChatThread(fixture.roleId, "Fintech SDRs");

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expectHydrated(chatOptionsButton(page, "Fintech SDRs"));
    await chatOptionsButton(page, "Fintech SDRs").click();
    await page.getByRole("menuitem", { name: threads.rename }).click();
    await bumpSourcingThreadLock(only.id);
    const field = page.getByRole("textbox", { name: threads.renameField });
    await field.fill("Too late");
    await field.press("Enter");

    await expect(chatList(page).getByRole("alert")).toHaveText(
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

    // A chat is a link: Enter on it opens the chat.
    await chatLink(page, "NYC sellers").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`thread=${second.id}`, "u"));
    await expectViewedChat(page, "NYC sellers");

    // Tab takes the link's focus to its options button, whose menu opens from
    // the keyboard on its first item, Rename.
    await chatLink(page, "NYC sellers").focus();
    const options = chatOptionsButton(page, "NYC sellers");
    await page.keyboard.press("Tab");
    await expect(options).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("menuitem", { name: threads.rename }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: threads.close }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");

    // Escape cancels a rename and focus returns to the options button.
    await page.keyboard.press("Enter");
    const field = page.getByRole("textbox", { name: threads.renameField });
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(options).toBeFocused();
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
    await expect(options).toBeFocused();

    // Tab reaches the confirm button, and Enter closes the chat onto its
    // neighbour.
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("menuitem", { name: threads.rename }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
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

test.describe("the chat list at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("truncates a long title with no page overflow, lists every chat in its drawer, and passes an accessibility scan", async ({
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
    const strip = drawerStrip(page);
    await expect(strip).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    const titleTruncated = await strip
      .locator(".truncate")
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(titleTruncated).toBe(true);
    const stripBox = await strip.boundingBox();
    expect(stripBox).not.toBeNull();
    expect(stripBox!.x + stripBox!.width).toBeLessThanOrEqual(375);

    await strip.click();
    await expect(chatList(page).getByRole("link")).toHaveCount(5);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    for (const control of [
      newPersonaButton(page),
      chatOptionsButton(page, longTitle),
    ]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-list-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the new persona and the unknown chat notice at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("leaves the new persona's composer in focus once the drawer has closed", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await drawerStrip(page).click();
    await newPersonaButton(page).click();

    await expect.poll(() => threadParam(page)).not.toBeNull();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(composer(page)).toBeFocused();
    await expect(drawerStrip(page)).not.toBeFocused();
  });

  test("shows the notice for an unknown chat in the chat pane, where a phone reads it", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech SDRs");

    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );

    const notice = (await sourcingWorkspace(page)).getByRole("status").filter({
      hasText: threads.notFound,
    });
    await expect(notice).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await notice.getByRole("button", { name: threads.dismissNotice }).click();
    await expect(page.getByText(threads.notFound)).toHaveCount(0);
  });
});

test.describe("the chat list in dark mode", () => {
  test("renders the list, a read-only archived chat and the notice without contrast violations", async ({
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
    await expectHydrated(chatOptionsButton(page, "NYC sellers"));
    await chatOptionsButton(page, "NYC sellers").click();
    await page.getByRole("menuitem", { name: threads.close }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: threads.archiveDialog.confirm })
      .click();
    // The page behind a modal is hidden from the accessibility tree, so wait
    // for the dialog to leave before reading the list.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectViewedChat(page, "Fintech SDRs");

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await expect(archivedGroup(page)).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-list-dark-mode-axe-results",
      page,
      testInfo,
    });

    await page.goto(
      `/roles/${fixture.roleId}/sourcing?thread=00000000-0000-4000-8000-000000000042`,
    );
    await expect(
      (await sourcingWorkspace(page)).getByText(threads.notFound),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-list-dark-mode-notice-axe-results",
      page,
      testInfo,
    });
  });
});

function approveButton(page: Page, name: string) {
  return candidateCard(page, name).getByRole("button", {
    exact: true,
    name: decision.approve,
  });
}

test.describe("a person another chat already found", () => {
  const shared: ExaCardRow = {
    band: "match",
    name: "Shared Person",
    slug: "shared-person",
  };
  const decided: ExaCardRow = {
    band: "match",
    name: "Decided Person",
    slug: "decided-person",
  };

  test("a person another chat already found reads Also in the chat and is decided from here, and one already decided is left out", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(fixture.roleId, "Fintech ICs");
    const second = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      [
        shared,
        decided,
        { band: "match", name: "First Chat Person", slug: "first-chat" },
      ],
      { strategyId: first.id },
    );

    // One person is approved in the first chat before the second one runs.
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await expectViewedChat(page, "Fintech ICs");
    await approveCandidate(page, approveButton(page, "Decided Person"));

    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      [
        shared,
        decided,
        { band: "match", name: "Second Chat Person", slug: "second-chat" },
      ],
      { strategyId: second.id },
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${second.id}`);
    await expectViewedChat(page, "NYC sellers");
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();

    // A run from another chat is not shown here, only what this chat's own
    // search found, and nobody it had already decided.
    await expect(candidateCard(page, "First Chat Person")).toHaveCount(0);
    await expect(candidateCard(page, "Decided Person")).toHaveCount(0);
    await expect(candidateCard(page, "Second Chat Person")).toBeVisible();

    // The undecided person the first chat found reads where, with a link
    // there, and is decided from this card.
    const card = candidateCard(page, "Shared Person");
    await expect(card).toContainText(
      sourcing.results.alsoIn.chat
        .replace("<link>", "")
        .replace("</link>", "")
        .replace("{title}", "Fintech ICs")
        .replace("{decision}", sourcing.results.alsoIn.decision.pending),
    );
    await expect(
      card.getByRole("link", { name: "“Fintech ICs”" }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", {
        name: englishMessages.Product.rejection.trigger,
      }),
    ).toBeEnabled();
    await approveCandidate(page, approveButton(page, "Shared Person"));
    await expect(
      card.getByText(approvedText(approvalTags.strong_trajectory)),
    ).toBeVisible();
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 2,
      ready: 2,
      reviewActions: 2,
    });

    // The card stays after the page renders again, with its decision.
    await page.reload();
    await expectViewedChat(page, "NYC sellers");
    await expect(
      candidateCard(page, "Shared Person").getByText(
        approvedText(approvalTags.strong_trajectory),
      ),
    ).toBeVisible();
    await expect(approveButton(page, "Shared Person")).toHaveCount(0);

    // The decision is the Candidacy's: the chat that found them reads it too.
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);
    await expectViewedChat(page, "Fintech ICs");
    await expect(
      candidateCard(page, "Shared Person").getByText(
        approvedText(approvalTags.strong_trajectory),
      ),
    ).toBeVisible();
    await expect(approveButton(page, "Shared Person")).toHaveCount(0);
    await expect(matchesList(page).getByRole("article")).toHaveCount(3);
  });
});
