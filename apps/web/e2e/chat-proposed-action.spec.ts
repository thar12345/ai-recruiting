import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  changeStrategyAfterProposal,
  countSearchRuns,
  expireProposal,
  readProposal,
  readProposalAuditRows,
  seedProposal,
  shortenProposal,
  type ProposalFixture,
} from "./chat-proposal-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const copy = englishMessages.Product.Chat.proposal;
const search = copy.sourcingSearch;
const shell = englishMessages.Product.Chat.shell;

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

const executedText =
  englishMessages.Product.Chat.proposal.state.executed.replace(
    "{number, number}",
    "1",
  );

function card(page: Page) {
  return page.getByRole("group", { name: search.heading });
}

async function openProposal(page: Page, proposal: ProposalFixture) {
  await page.goto(`/chat/${proposal.chatId}`);
  const confirm = card(page).getByRole("button", {
    exact: true,
    name: search.approve,
  });
  await expect(confirm).toBeVisible();
  await expectHydrated(confirm);
  return confirm;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

test.describe("confirming a paid search", () => {
  for (const viewport of viewports) {
    test(`starts the search once and keeps the answer across a reload at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
      const confirm = await openProposal(page, proposal);

      await expect(card(page).getByText(proposal.roleTitle)).toBeVisible();
      await expect(card(page).getByText(proposal.companyName)).toBeVisible();
      await expect(card(page).getByText("Spend cap $2.50")).toBeVisible();
      await expect(
        card(page).getByText(/^Expires in \d+:\d\d$/u),
      ).toBeVisible();
      await expect(card(page).getByText(search.badge.waiting)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-proposal-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`proposal-pending-${viewport.name}.png`),
      });
      expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);

      await confirm.click();

      await expect(
        card(page).getByRole("status").filter({ hasText: executedText }),
      ).toBeVisible();
      await expect(
        card(page).getByRole("button", { exact: true, name: search.approve }),
      ).toHaveCount(0);
      await expect(card(page).getByText(search.badge.waiting)).toHaveCount(0);
      await expect(card(page).getByText(search.badge.approved)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-proposal-executed-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`proposal-executed-${viewport.name}.png`),
      });

      expect(await countSearchRuns(chat, proposal.roleId)).toBe(1);
      const row = await readProposal(chat, proposal.proposalId);
      expect(row).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "run_requested",
        status: "executed",
      });
      // The stored result is identifiers and a count, nothing the Member read.
      expect(Object.keys(row.result ?? {}).sort()).toEqual([
        "jobId",
        "runId",
        "runNumber",
        "wasReplayed",
      ]);
      const audit = await readProposalAuditRows(chat, proposal.proposalId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).not.toContain(proposal.roleTitle);
      expect(audit[0]).not.toContain(proposal.companyName);

      // The card reads the database, so it still says what happened.
      await page.reload();
      await expect(
        card(page).getByRole("status").filter({ hasText: executedText }),
      ).toBeVisible();
      expect(await countSearchRuns(chat, proposal.roleId)).toBe(1);
    });
  }

  test("starts one search for a double click", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const confirm = await openProposal(page, proposal);

    await confirm.dblclick();

    await expect(
      card(page).getByRole("status").filter({ hasText: executedText }),
    ).toBeVisible();
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(1);
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "executed",
    );
    expect(await readProposalAuditRows(chat, proposal.proposalId)).toHaveLength(
      1,
    );
  });

  test("lets two tabs confirm at once and starts one search, which both show", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const first = await openProposal(page, proposal);
    const other = await page.context().newPage();
    const second = await openProposal(other, proposal);

    await Promise.all([first.click(), second.click()]);

    for (const tab of [page, other]) {
      await expect(
        card(tab).getByRole("status").filter({ hasText: executedText }),
      ).toBeVisible();
    }
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(1);
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "executed",
    );
    await other.close();
  });

  test("says the search changed and offers Propose again when the strategy moved on", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const harness = await installChatTurnHarness(page, chat);
    const confirm = await openProposal(page, proposal);
    await changeStrategyAfterProposal(proposal);

    await confirm.click();

    await expect(
      card(page).getByRole("status").filter({ hasText: copy.state.stale }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: search.approve }),
    ).toHaveCount(0);
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
      outcomeCode: "not_current_version",
      status: "stale",
    });

    harness.enqueue([{ text: ["I will prepare the search again."] }]);
    await card(page)
      .getByRole("button", { exact: true, name: copy.proposeAgain })
      .click();

    await expect(
      page
        .getByRole("log", { name: shell.conversation.logLabel })
        .getByText(copy.proposeAgainMessage),
    ).toBeVisible();
    await expect(
      page.getByText("I will prepare the search again."),
    ).toBeVisible();
  });

  test("shows an expired proposal as expired and starts nothing", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    await expireProposal(chat, proposal.proposalId);

    await page.goto(`/chat/${proposal.chatId}`);

    await expect(
      card(page).getByRole("status").filter({ hasText: copy.state.expired }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: search.approve }),
    ).toHaveCount(0);
    await expect(
      card(page).getByRole("button", { exact: true, name: copy.proposeAgain }),
    ).toBeVisible();
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "expired",
    );
  });

  test("lets the countdown reach zero and then shows the proposal expired", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    await shortenProposal(chat, proposal.proposalId, 6);

    await openProposal(page, proposal);
    await expect(card(page).getByText(/^Expires in 0:0\d$/u)).toBeVisible();

    await expect(
      card(page).getByRole("status").filter({ hasText: copy.state.expired }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      card(page).getByRole("button", { exact: true, name: search.approve }),
    ).toHaveCount(0);
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
  });

  test("offers no Dismiss on a search prompt, only Approve and Request changes", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    await openProposal(page, proposal);

    await expect(
      card(page).getByRole("button", {
        exact: true,
        name: search.requestChanges.button,
      }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: copy.dismiss }),
    ).toHaveCount(0);
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "pending",
    );
  });

  test("sends a Member who is no longer active away and leaves the proposal alone", async ({
    chat,
    page,
    revokeMember,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const confirm = await openProposal(page, proposal);
    await revokeMember();

    await confirm.click();

    await expect(page).toHaveURL(/\/not-authorized/u);
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "pending",
    );
  });
});
