import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  moveRun,
  readProposal,
  readRunLineage,
  seedSearchedChat,
  type SearchedChatFixture,
} from "./chat-proposal-fixture";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const findMore = chatCopy.toolResult.findMore;
const job = chatCopy.job;
const panelCopy = chatCopy.packPanel;
const cardsBanner =
  englishMessages.Product.Role.sourcing.components.cards.banner;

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

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1440 },
] as const;

async function shoot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  // The repository's evidence folder, two levels above the web app.
  const evidenceDirectory = path.resolve(
    testInfo.config.rootDir,
    "../../../.provena-agent/evidence",
  );
  mkdirSync(evidenceDirectory, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDirectory, name) });
  await page.screenshot({ path: testInfo.outputPath(name) });
}

function card(page: Page) {
  return page.getByRole("group", { name: copy.heading });
}

function statusCard(page: Page, number: number) {
  return page.getByRole("group", {
    exact: true,
    name: job.headingNumbered.replace("{number, number}", String(number)),
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function proposeFindMore(
  chat: ChatFixture,
  searched: SearchedChatFixture,
  packId: string | null = null,
): Promise<void> {
  await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: searched.chatId,
    focus: { companyId: searched.companyId, roleId: searched.roleId },
    message: "Find more like these.",
    openGates: ["exa_search"],
    script: [
      {
        toolCalls: [
          {
            input: { packId, roleId: searched.roleId },
            toolName: "sourcing_find_more",
          },
        ],
      },
      {
        text: ["I proposed finding more. Confirm the card to start it."],
      },
    ],
  });
}

async function openChat(page: Page, searched: SearchedChatFixture) {
  await page.goto(`/chat/${searched.chatId}`);
  const confirm = card(page)
    .first()
    .getByRole("button", { exact: true, name: copy.confirm });
  await expect(confirm).toBeVisible();
  await expectHydrated(confirm);
  return confirm;
}

async function proposalIdOf(
  chat: ChatFixture,
  searched: SearchedChatFixture,
): Promise<string> {
  const rows = await chat.queryOwner<{ id: string }>(
    `select id from app.agent_proposed_actions
     where conversation_id = $1::uuid and tool_name = 'sourcing_find_more'
     order by created_at desc limit 1`,
    [searched.chatId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("No Find more proposal.");
  return id;
}

test.describe("finding more people with the search this chat already ran", () => {
  for (const viewport of viewports) {
    test(`proposes, spends only on Confirm, continues into a new run and opens it at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const searched = await seedSearchedChat(
        chat,
        syntheticSession.ids.memberId,
      );
      await proposeFindMore(chat, searched);
      const confirm = await openChat(page, searched);
      const region = card(page).first();

      // The card says what it continues, what it keeps and what it costs.
      await expect(region.getByText(findMore.title)).toBeVisible();
      await expect(region.getByText(searched.roleTitle)).toBeVisible();
      const facts = region.getByRole("list", { name: findMore.factsLabel });
      await expect(facts).toContainText("Continues run 1");
      await expect(facts).toContainText(
        "Run 1 has 3 matches and 2 near misses",
      );
      await expect(facts).toContainText("becomes read-only");
      await expect(facts).toContainText("Spends at most $2.50");
      await expect(facts).toContainText("Looks for up to 50 matches");
      expect(await readRunLineage(chat, searched.roleId)).toHaveLength(1);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-find-more-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await shoot(
        page,
        testInfo,
        `pro588-find-more-card-${String(viewport.width)}.png`,
      );

      // Keyboard alone: the card's own button takes focus and Enter confirms.
      await confirm.focus();
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        region.getByRole("status").filter({
          hasText: copy.state.executed.replace("{number, number}", "2"),
        }),
      ).toBeVisible();

      // One new run, a child of the pack the card named.
      const lineage = await readRunLineage(chat, searched.roleId);
      expect(lineage).toHaveLength(2);
      const child = lineage[1];
      expect(child).toMatchObject({
        lineageKind: "continuation",
        parentRunId: searched.parentRunId,
        runNumber: 2,
      });
      expect(
        await readProposal(chat, await proposalIdOf(chat, searched)),
      ).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "run_requested",
        status: "executed",
      });

      // The status card follows it, and "Open Candidate Pack" opens the new run.
      await expect(statusCard(page, 2)).toBeVisible();
      await moveRun(chat, child?.id ?? "", {
        matchCount: 3,
        nearMissCount: 2,
        scannedCount: 40,
        status: "completed",
      });
      const openPack = statusCard(page, 2).getByRole("button", {
        name: job.openPack,
      });
      await expect(openPack).toBeVisible();
      await expectHydrated(openPack);
      await openPack.click();
      const panel = page.getByRole(
        viewport.width >= 1280 ? "complementary" : "dialog",
        { name: /^Run 2 candidates$/u },
      );
      await expect(panel).toBeVisible();
      // The new run carries the earlier run's candidates.
      await expect(
        panel.getByRole("tab", {
          name: panelCopy.tabs.matches.replace("{count, number}", "3"),
        }),
      ).toBeVisible();
      await shoot(
        page,
        testInfo,
        `pro588-find-more-new-pack-${String(viewport.width)}.png`,
      );
      await expectNoAccessibilityViolations({
        attachmentName: `chat-find-more-pack-${viewport.name}-axe`,
        page,
        testInfo,
      });
    });
  }

  test("keeps the earlier run readable and read-only once the new run is ready", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(viewports[1]);
    const searched = await seedSearchedChat(
      chat,
      syntheticSession.ids.memberId,
    );
    await proposeFindMore(chat, searched, searched.parentRunId);
    const confirm = await openChat(page, searched);
    await confirm.click();
    await expect(
      card(page)
        .first()
        .getByRole("status")
        .filter({
          hasText: copy.state.executed.replace("{number, number}", "2"),
        }),
    ).toBeVisible();
    const [, child] = await readRunLineage(chat, searched.roleId);
    await moveRun(chat, child?.id ?? "", {
      matchCount: 3,
      nearMissCount: 2,
      scannedCount: 40,
      status: "completed",
    });

    await page.reload();
    const parentPack = page
      .getByRole("button", { name: /^Open Candidate Pack for run 1$/u })
      .first();
    await expect(parentPack).toBeVisible();
    await expectHydrated(parentPack);
    await parentPack.click();
    const panel = page.getByRole("complementary", {
      name: /^Run 1 candidates$/u,
    });
    await expect(panel).toBeVisible();
    await expect(panel.getByText(cardsBanner.supersededTitle)).toBeVisible();
    await expect(panel.getByText(cardsBanner.superseded)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: /^Approve|^Reject/u }),
    ).toHaveCount(0);
    await shoot(page, testInfo, "pro588-find-more-earlier-pack-1440.png");
  });

  test("refuses a Find more for a brief edited since the search, before any card", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(viewports[1]);
    const searched = await seedSearchedChat(
      chat,
      syntheticSession.ids.memberId,
    );
    await chat.queryOwner(
      `insert into app.agent_sourcing_briefs (
         conversation_id, company_id, role_id, version_number, brief_json, source,
         created_by_member_id)
       select brief_row.conversation_id, brief_row.company_id, brief_row.role_id,
         brief_row.version_number + 1, brief_row.brief_json, 'member',
         brief_row.created_by_member_id
       from app.agent_sourcing_briefs as brief_row
       where brief_row.id = $1::uuid`,
      [searched.briefId],
    );
    await proposeFindMore(chat, searched);

    await page.goto(`/chat/${searched.chatId}`);

    const refusal = page.getByText(
      chatCopy.notices.refused.findMore.briefChangedSinceSearch,
    );
    await expect(refusal).toBeHidden();
    const checked = page.getByRole("button", {
      exact: true,
      name: chatCopy.shell.conversation.checked.summary.replace(
        "{count, number}",
        "1",
      ),
    });
    await expect(checked).toHaveAttribute("aria-expanded", "false");
    await expectHydrated(checked);
    await checked.click();
    await expect(checked).toHaveAttribute("aria-expanded", "true");
    await expect(refusal).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect(await readRunLineage(chat, searched.roleId)).toHaveLength(1);
  });
});
