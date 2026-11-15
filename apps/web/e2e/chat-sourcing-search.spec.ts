import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  changeBriefAfterProposal,
  countSearchRuns,
  proposedPreference,
  proposedSearches,
  readProposal,
  readSavedRanking,
  seedProposal,
  type ProposalFixture,
} from "./chat-proposal-fixture";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const search = copy.sourcingSearch;
const briefCopy = chatCopy.sourcingBrief;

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

// One chat prompt is active at a time, and a search holds the Role it runs for,
// so these stories run one after another.
test.describe.configure({ mode: "serial" });

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

function card(page: Page) {
  return page.getByRole("group", { name: copy.heading });
}

async function openCard(page: Page, proposal: ProposalFixture) {
  await page.goto(`/chat/${proposal.chatId}`);
  const confirm = card(page)
    .first()
    .getByRole("button", { exact: true, name: copy.confirm });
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

async function approvedVersionOf(chat: ChatFixture, strategyId: string) {
  const rows = await chat.queryOwner<{ approved: string | null }>(
    `select latest_approved_version_id as approved from app.strategies where id = $1::uuid`,
    [strategyId],
  );
  return rows[0]?.approved ?? null;
}

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

test.describe("proposing the paid search from a ready brief", () => {
  for (const viewport of viewports) {
    test(`shows what the search requires, runs and costs, and starts it from the keyboard at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedProposal(chat, syntheticSession.ids.memberId, [
        proposedPreference,
      ]);
      const confirm = await openCard(page, proposal);
      const region = card(page);

      await expect(region.getByText(search.title)).toBeVisible();
      await expect(region.getByText(proposal.roleTitle)).toBeVisible();
      const requirements = region.getByRole("list", {
        name: search.requirementsLabel,
      });
      await expect(requirements).toContainText(
        briefCopy.summary.companies.anyTarget,
      );
      await expect(requirements).toContainText(
        briefCopy.summary.companies.anyExcluded,
      );
      await expect(requirements).toContainText(briefCopy.summary.location.any);
      await expect(requirements).toContainText(briefCopy.summary.seniority.any);
      await expect(requirements).not.toContainText(briefCopy.item.compensation);
      await expect(region.getByText("2 web searches")).toBeVisible();
      for (const query of proposedSearches) {
        await expect(
          region.getByText(
            `${query.query} (up to ${String(query.numResults)} results)`,
          ),
        ).toBeVisible();
      }
      await expect(region.getByText("Spends at most $2.50")).toBeVisible();
      await expect(
        region.getByText("Looks for up to 50 matches"),
      ).toBeVisible();
      expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
      expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
      expect(await readSavedRanking(chat, proposal.versionId)).toEqual([
        {
          companyIds: null,
          kind: "judgement",
          max: null,
          min: null,
          signal: null,
          text: proposedPreference,
          values: null,
          weight: "medium",
        },
      ]);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-search-proposal-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro586-search-card-pending-${viewport.name}.png`,
        ),
      });

      // Keyboard alone: the card's own button takes focus and Enter confirms.
      await confirm.focus();
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(
        region.getByRole("status").filter({
          hasText: copy.state.executed.replace("{number, number}", "1"),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("group", {
          exact: true,
          name: chatCopy.job.headingNumbered.replace("{number, number}", "1"),
        }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-search-proposal-started-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro586-search-card-started-${viewport.name}.png`,
        ),
      });

      expect(await countSearchRuns(chat, proposal.roleId)).toBe(1);
      expect(await approvedVersionOf(chat, proposal.strategyId)).toBe(
        proposal.versionId,
      );
      expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "run_requested",
        status: "executed",
      });
      const runs = await chat.queryOwner<{ versionId: string }>(
        `select strategy_version_id as "versionId" from app.sourcing_runs where role_id = $1::uuid`,
        [proposal.roleId],
      );
      expect(runs.map((row) => row.versionId)).toEqual([proposal.versionId]);
    });
  }

  test("says the brief changed, starts nothing and approves nothing when the brief was edited after the card", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(viewports[1]);
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const confirm = await openCard(page, proposal);
    await changeBriefAfterProposal(chat, proposal);

    await confirm.click();

    await expect(
      card(page).getByRole("status").filter({ hasText: copy.state.stale }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: copy.confirm }),
    ).toHaveCount(0);
    await expect(
      card(page).getByRole("button", {
        exact: true,
        name: copy.proposeAgain,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "chat-search-proposal-stale-axe",
      page,
      testInfo,
    });
    await page.screenshot({
      path: testInfo.outputPath("pro586-search-card-stale-desktop.png"),
    });
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
    expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
      outcomeCode: "brief_changed",
      status: "stale",
    });
  });

  test("makes the first card stale when a second proposal replaces its version", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const companyRows = await chat.queryOwner<{ companyId: string }>(
      `select company_id as "companyId" from app.roles where id = $1::uuid`,
      [proposal.roleId],
    );
    await chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId: proposal.chatId,
      focus: {
        companyId: companyRows[0]?.companyId ?? "",
        roleId: proposal.roleId,
      },
      message: "Propose it again with one wider search",
      openGates: ["exa_search"],
      script: [
        {
          toolCalls: [
            {
              input: {
                preferences: [],
                roleId: proposal.roleId,
                summary: "Synthetic account executives, one wider search.",
                variants: [
                  {
                    numResults: 80,
                    query: "synthetic account executives in analytics software",
                  },
                ],
              },
              toolName: "sourcing_propose_search",
            },
          ],
        },
        { text: ["I proposed a wider search."] },
      ],
    });
    const confirm = await openCard(page, proposal);

    await confirm.click();

    await expect(
      card(page)
        .first()
        .getByRole("status")
        .filter({ hasText: copy.state.stale }),
    ).toBeVisible();
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
      outcomeCode: "not_current_version",
      status: "stale",
    });
    expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
  });
});
