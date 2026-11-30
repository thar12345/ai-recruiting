import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  changeBriefAfterProposal,
  countSearchRuns,
  markedProposedPrompt,
  promptTextOf,
  proposedPreference,
  proposedSearches,
  readProposal,
  readSavedPrompt,
  readSavedRanking,
  revisedProposedPrompt,
  roleBrainMustHave,
  seedProposal,
  type ProposalFixture,
} from "./chat-proposal-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const search = copy.sourcingSearch;
const shell = chatCopy.shell;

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
  return page.getByRole("group", { name: search.heading });
}

async function openCard(page: Page, proposal: ProposalFixture) {
  await page.goto(`/chat/${proposal.chatId}`);
  const approve = card(page)
    .first()
    .getByRole("button", { exact: true, name: search.approve });
  await expect(approve).toBeVisible();
  await expectHydrated(approve);
  return approve;
}

async function showReplacedSearch(page: Page): Promise<void> {
  await expect(card(page)).toHaveCount(1);
  await expect(
    page.getByText(shell.conversation.replaced.summary, { exact: true }),
  ).toBeVisible();
  const show = page.getByRole("button", {
    exact: true,
    name: shell.conversation.replaced.show,
  });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expectHydrated(show);
  await show.click();
  await expect(
    page.getByRole("button", {
      exact: true,
      name: shell.conversation.replaced.hide,
    }),
  ).toHaveAttribute("aria-expanded", "true");
}

/** The card's prompt paragraph, found by its first words. */
function promptOf(page: Page, text: string) {
  return card(page)
    .first()
    .getByText(text.slice(0, 20), { exact: false })
    .locator("xpath=ancestor::p[1]");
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

/** The agent proposes the same Role's search again with one wider search, as a later turn would. */
async function proposeWiderSearch(
  chat: ChatFixture,
  proposal: ProposalFixture,
) {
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
              compensationOverride: null,
              preferences: [],
              prompt: [
                {
                  source: "member",
                  text: "Synthetic account executives, one wider search.",
                },
              ],
              roleId: proposal.roleId,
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
}

test.describe("approving the search prompt", () => {
  for (const viewport of viewports) {
    test(`shows the prompt with its marked additions and no search lines, and approves it from the keyboard at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedProposal(
        chat,
        syntheticSession.ids.memberId,
        [proposedPreference],
        { prompt: markedProposedPrompt, roleBrainMustHave },
      );
      const approve = await openCard(page, proposal);
      const region = card(page);
      const prompt = promptOf(page, promptTextOf(markedProposedPrompt));

      await expect(region.getByText(proposal.roleTitle)).toBeVisible();
      await expect(region.getByText(search.badge.waiting)).toBeVisible();
      // The prompt reads whole, the AI's part solid-underlined and the Role
      // Brain's dashed, and the legend names the marks the prompt carries.
      await expect(prompt).toContainText("Synthetic account executives");
      await expect(
        prompt.locator("span.underline.decoration-dashed"),
      ).toHaveCount(1);
      await expect(
        prompt.locator("span.underline:not(.decoration-dashed)"),
      ).toHaveCount(1);
      await expect(
        prompt.locator("span.underline.decoration-dashed"),
      ).toContainText("who have sold to banks");
      await expect(
        prompt.locator("span.underline:not(.decoration-dashed)"),
      ).toContainText("at fast-growing analytics companies");
      const legend = region.getByRole("list", { name: search.legend.label });
      await expect(legend).toContainText("Solid underline");
      await expect(legend).toContainText("Dashed underline");
      await expect(legend).not.toContainText("Highlighted");
      // What goes to Exa stays behind the scenes: no search lines, no counts of
      // them, no requirement rows.
      for (const line of proposedSearches) {
        await expect(page.getByText(line.query)).toHaveCount(0);
      }
      await expect(page.getByText(/web search/u)).toHaveCount(0);
      await expect(
        region.getByRole("list", { name: /requirements/iu }),
      ).toHaveCount(0);
      await expect(region.getByText("Looks for about 50 people")).toBeVisible();
      await expect(region.getByText("Spend cap $2.50")).toBeVisible();
      await expect(region.getByText(/^Expires in \d+:\d\d$/u)).toBeVisible();
      await expect(
        region.getByRole("button", {
          exact: true,
          name: search.requestChanges.button,
        }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { exact: true, name: copy.dismiss }),
      ).toHaveCount(0);

      expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
      expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
      expect(await readSavedPrompt(chat, proposal.versionId)).toBe(
        promptTextOf(markedProposedPrompt),
      );
      // A must-have the Role Brain filled in on its own ranks matches rather
      // than requiring them, so it is saved ahead of the agent's preference.
      expect(await readSavedRanking(chat, proposal.versionId)).toEqual([
        {
          companyIds: null,
          kind: "judgement",
          max: null,
          min: null,
          signal: null,
          text: roleBrainMustHave,
          values: null,
          weight: "medium",
        },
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
        attachmentName: `chat-search-prompt-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro606-search-prompt-pending-${viewport.name}.png`,
        ),
      });

      // Keyboard alone: Approve takes focus and Enter approves, through the
      // card's existing confirm path.
      await approve.focus();
      await expect(approve).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(
        region.getByRole("status").filter({
          hasText: copy.state.executed.replace("{number, number}", "1"),
        }),
      ).toBeVisible();
      await expect(region.getByText(search.badge.approved)).toBeVisible();
      await expect(
        page.getByRole("group", {
          exact: true,
          name: chatCopy.job.headingNumbered.replace("{number, number}", "1"),
        }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { exact: true, name: search.approve }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-search-prompt-approved-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro606-search-prompt-approved-${viewport.name}.png`,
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

  for (const viewport of viewports) {
    test(`sends the Member's words, replaces the card once a revised prompt arrives and marks what changed at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedProposal(
        chat,
        syntheticSession.ids.memberId,
        [],
        { prompt: markedProposedPrompt, roleBrainMustHave },
      );
      const harness = await installChatTurnHarness(page, chat);
      await openCard(page, proposal);
      const first = card(page).first();
      const change = "Add Canada and make it a nice-to-have.";

      // Keyboard alone: Tab to Request changes, open the field, send with Enter.
      const request = first.getByRole("button", {
        exact: true,
        name: search.requestChanges.button,
      });
      await request.focus();
      await page.keyboard.press("Enter");
      const field = first.getByRole("textbox", {
        name: search.requestChanges.label,
      });
      await expect(field).toBeFocused();
      await expect(request).toHaveAttribute("aria-expanded", "true");
      await expect(
        first.getByRole("button", { exact: true, name: search.approve }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(
          `pro606-search-prompt-request-changes-${viewport.name}.png`,
        ),
      });

      // Escape closes it without sending, and focus goes back to the button.
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await expect(request).toBeFocused();

      await page.keyboard.press("Enter");
      await field.fill(change);
      harness.enqueue(
        [
          {
            toolCalls: [
              {
                input: {
                  compensationOverride: null,
                  preferences: [],
                  prompt: revisedProposedPrompt,
                  roleId: proposal.roleId,
                  variants: proposedSearches,
                },
                toolName: "sourcing_propose_search",
              },
            ],
          },
          { text: ["I updated the search. Approve it when you are ready."] },
        ],
        { openGates: ["exa_search"] },
      );
      await page.keyboard.press("Enter");

      // The Member's words are posted to the chat as their message.
      await expect(
        page
          .getByRole("log", { name: shell.conversation.logLabel })
          .getByText(change),
      ).toBeVisible();
      await showReplacedSearch(page);
      await expect(card(page)).toHaveCount(2);
      const [older, newer] = [card(page).nth(0), card(page).nth(1)];
      await expect(older.getByText(search.badge.replaced)).toBeVisible();
      await expect(
        older.getByRole("button", { exact: true, name: search.approve }),
      ).toHaveCount(0);
      await expect(
        older.getByRole("button", {
          exact: true,
          name: search.requestChanges.button,
        }),
      ).toHaveCount(0);
      await expect(
        older.getByRole("list", { name: search.legend.label }),
      ).toHaveCount(0);
      await expect(newer.getByText(search.badge.waiting)).toBeVisible();
      await expect(
        newer.getByRole("button", { exact: true, name: search.approve }),
      ).toBeVisible();
      // The revised card says what changed since the earlier one.
      await expect(
        newer.getByRole("list", { name: search.legend.label }),
      ).toContainText("Highlighted");
      await expect(newer.locator("span.bg-accent").first()).toContainText(
        /ideally|Canada/u,
      );
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-search-prompt-revised-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro606-search-prompt-replaced-${viewport.name}.png`,
        ),
      });

      // Nothing started, and the earlier proposal is still the database's
      // pending one: the page says replaced, the server decides on a click.
      expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
      expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
        status: "pending",
      });
    });
  }

  test("says the brief changed, starts nothing and approves nothing when the brief was edited after the card", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(viewports[1]);
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const approve = await openCard(page, proposal);
    await changeBriefAfterProposal(chat, proposal);

    await approve.click();

    await expect(
      card(page).getByRole("status").filter({ hasText: copy.state.stale }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: search.approve }),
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
      path: testInfo.outputPath("pro606-search-prompt-stale-desktop.png"),
    });
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
    expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
      outcomeCode: "brief_changed",
      status: "stale",
    });
  });

  test("shows the first card as replaced before any click, with the database still holding it pending", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    await proposeWiderSearch(chat, proposal);
    await page.goto(`/chat/${proposal.chatId}`);
    await showReplacedSearch(page);
    await expect(card(page)).toHaveCount(2);
    const first = card(page).first();

    // The transcript marks replacement while the proposal remains pending.
    await expect(first.getByText(search.badge.replaced)).toBeVisible();
    await expect(
      first.getByRole("button", { exact: true, name: search.approve }),
    ).toHaveCount(0);
    await expect(
      card(page)
        .last()
        .getByRole("button", { exact: true, name: search.approve }),
    ).toBeVisible();
    expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
      status: "pending",
    });
    expect(await countSearchRuns(chat, proposal.roleId)).toBe(0);
    expect(await approvedVersionOf(chat, proposal.strategyId)).toBeNull();
  });

  test("makes the first card stale when it is approved from a page that had not seen the second proposal", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedProposal(chat, syntheticSession.ids.memberId);
    const approve = await openCard(page, proposal);
    await proposeWiderSearch(chat, proposal);

    await approve.click();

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

    // Read again with the second proposal drawn, the stale card says replaced.
    await page.reload();
    await showReplacedSearch(page);
    await expect(card(page)).toHaveCount(2);
    await expect(
      card(page).first().getByText(search.badge.replaced),
    ).toBeVisible();
  });
});

test.describe("compensation on search proposals", () => {
  test.use({ video: "on" });
  for (const viewport of viewports) {
    test(`confirms a compensation override for this search at ${viewport.width}px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedProposal(
        chat,
        syntheticSession.ids.memberId,
        [],
        {
          compensationOverride: {
            baseMax: null,
            totalMax: 300_000,
            currency: "CAD",
            memberWords: "CAD 300k total",
          },
          memberMessage: "For this search use CAD 300k total",
        },
      );
      const approve = await openCard(page, proposal);
      const region = card(page);
      await expect(
        region.getByText(
          englishMessages.Product.Compensation.budgetCap
            .replace(
              "{basis}",
              englishMessages.Product.Compensation.components.total,
            )
            .replace("{amount}", "CAD 300,000"),
        ),
      ).toBeVisible();
      await expect(
        region.getByText(
          englishMessages.Product.Compensation.sources.search_override,
        ),
      ).toBeVisible();
      await testInfo.attach(`compensation-proposal-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        attachmentName: `compensation-proposal-${viewport.width}-axe`,
        page,
        testInfo,
      });
      await approve.click();
      await expect.poll(() => countSearchRuns(chat, proposal.roleId)).toBe(1);
      const rows = await chat.queryOwner<{ policy: unknown }>(
        "select compensation_policy_json as policy from app.sourcing_runs where role_id=$1::uuid",
        [proposal.roleId],
      );
      expect(rows[0]?.policy).toMatchObject({
        source: "search_override",
        budgets: [
          { basis: "total", currency: "CAD", period: "annual", max: 300_000 },
        ],
      });
      await expectNoHorizontalOverflow(page);
    });
  }
});
