import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const brief = chatCopy.sourcingBrief;
const card = brief.question.card;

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

// One chat prompt is active at a time, and a fixture activates its own when the
// database has none, so these stories run one after another.
test.describe.configure({ mode: "serial" });

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const lookupQuery = "synthetic payments infrastructure startups";

const questionTexts = {
  location: "Where should the person be based?",
  seniority: "What seniority should the person have?",
  targetCompanies: "Which companies should I look at?",
} as const;

const agentSource = {
  roleBrainOrdinal: null,
  section: null,
  source: "agent",
} as const;

/**
 * A chat on the Role with the agent's card already asked, as a search starts:
 * the agent reads the brief, looks companies up (the fixture's provider answers
 * a synthetic company, never a real one) and asks three questions, each with a
 * recommended answer. The lookup tool needs the Exa gate, which only this seeded
 * turn opens; the answers the page sends need none.
 */
async function startWithCard(chat: ChatFixture): Promise<string> {
  const roleId = chat.acmeRole.roleId;
  const card = {
    questions: [
      {
        itemKey: "target_companies",
        options: [
          {
            answerJson: null,
            label: "Northwind Synthetic",
            providerCompanyId: "northwind-synthetic",
            recommended: true,
          },
        ],
        quantifier: "any",
        recommendedFrom: agentSource,
        text: questionTexts.targetCompanies,
      },
      {
        itemKey: "location",
        options: [
          {
            answerJson: JSON.stringify({ any: true }),
            label: "Anywhere",
            providerCompanyId: null,
            recommended: true,
          },
          {
            answerJson: JSON.stringify({ countryCodes: ["US"] }),
            label: "United States",
            providerCompanyId: null,
            recommended: false,
          },
        ],
        quantifier: null,
        recommendedFrom: agentSource,
        text: questionTexts.location,
      },
      {
        itemKey: "seniority",
        options: [
          {
            answerJson: JSON.stringify({ any: true }),
            label: "Any",
            providerCompanyId: null,
            recommended: true,
          },
          {
            answerJson: JSON.stringify({ levels: ["senior"] }),
            label: "Senior",
            providerCompanyId: null,
            recommended: false,
          },
        ],
        quantifier: null,
        recommendedFrom: agentSource,
        text: questionTexts.seniority,
      },
    ],
    roleId,
  };
  const seeded = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: chat.acme.companyId, roleId },
    message: "Find me engineers for this role",
    openGates: ["exa_search"],
    script: [
      {
        toolCalls: [
          { input: { roleId }, toolName: "sourcing_get_brief" },
          {
            input: { numResults: 3, query: lookupQuery },
            toolName: "company_lookup",
          },
        ],
      },
      { toolCalls: [{ input: card, toolName: "sourcing_ask_question" }] },
      { text: ["I have a few questions before I can search."] },
    ],
  });
  return seeded.conversationId;
}

async function openChat(page: Page, chatId: string) {
  await page.goto(`/chat/${chatId}`);
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);
  return box;
}

function conversationLog(page: Page) {
  return page.getByRole("log", { name: shell.conversation.logLabel });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

type BriefRow = Readonly<{
  location_any: string | null;
  location_countries: string | null;
  pending: string | null;
  seniority_any: string | null;
  seniority_reason: string | null;
  seniority_status: string | null;
  source: string;
  target_company: string | null;
  target_reason: string | null;
  target_status: string | null;
  version_number: number;
}>;

async function readBriefVersions(
  chat: ChatFixture,
  chatId: string,
): Promise<readonly BriefRow[]> {
  return chat.queryOwner<BriefRow>(
    `select version_number, source,
       brief_json #>> '{items,target_companies,answer,companies,0,providerCompanyId}' as target_company,
       brief_json #>> '{items,target_companies,status}' as target_status,
       brief_json #>> '{items,target_companies,skipReason}' as target_reason,
       brief_json #>> '{items,location,answer,any}' as location_any,
       brief_json #>> '{items,location,answer,countryCodes,0}' as location_countries,
       brief_json #>> '{items,seniority,answer,any}' as seniority_any,
       brief_json #>> '{items,seniority,status}' as seniority_status,
       brief_json #>> '{items,seniority,skipReason}' as seniority_reason,
       brief_json #>> '{pendingQuestion,kind}' as pending
     from app.agent_sourcing_briefs
     where conversation_id = $1::uuid order by version_number`,
    [chatId],
  );
}

/** A recommended option: its label and its badge are one button, and no space joins them in the name. */
function recommendedOption(log: Locator, label: string) {
  return log.getByRole("button", {
    name: new RegExp(
      `^${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*${card.recommended}$`,
      "u",
    ),
  });
}

function flagButton(
  log: Locator,
  kind: "skipLabel" | "notSureLabel",
  text: string,
) {
  return log.getByRole("button", {
    name: card[kind].replace("{question}", text),
  });
}

test.describe("asking for the search brief on one card of questions", () => {
  for (const viewport of viewports) {
    test(`sends the recommended answers unchanged with the keyboard alone at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startWithCard(chat);
      await openChat(page, chatId);
      const log = conversationLog(page);

      await expect(log.getByText(card.title)).toBeVisible();
      await expect(log.getByText(card.intro)).toBeVisible();
      for (const [index, text] of [
        questionTexts.targetCompanies,
        questionTexts.location,
        questionTexts.seniority,
      ].entries()) {
        await expect(
          log.getByText(
            card.numbered
              .replace("{number, number}", String(index + 1))
              .replace("{question}", text),
          ),
        ).toBeVisible();
      }
      for (const label of ["Northwind Synthetic", "Anywhere", "Any"]) {
        await expect(recommendedOption(log, label)).toHaveAttribute(
          "aria-pressed",
          "true",
        );
      }
      await expect(
        log.getByText(
          card.answered
            .replace("{answered, number}", "3")
            .replace("{total, number}", "3"),
        ),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-brief-1-${testInfo.title.replaceAll(" ", "-")}-axe`,
        page,
        testInfo,
      });

      harness.enqueue([{ text: ["Thanks, that is noted."] }]);
      const send = log.getByRole("button", { name: card.send });
      await send.focus();
      await expect(send).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(
        log.getByRole("heading", { name: card.summaryTitle }),
      ).toBeFocused();
      await expect(log.getByText(card.sentMessage)).toBeVisible();
      await expect(log).toContainText("Thanks, that is noted.");
      const versions = await readBriefVersions(chat, chatId);
      expect(versions.at(-1)).toMatchObject({
        location_any: "true",
        pending: null,
        seniority_any: "true",
        source: "member",
        target_company: "northwind-synthetic",
        target_status: "answered",
      });
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-brief-2-${testInfo.title.replaceAll(" ", "-")}-axe`,
        page,
        testInfo,
      });
    });

    test(`changes one answer, skips one and marks one not sure with the keyboard at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startWithCard(chat);
      await openChat(page, chatId);
      const log = conversationLog(page);

      const change = log.getByRole("button", { name: "United States" });
      await change.focus();
      await page.keyboard.press("Space");
      await expect(change).toHaveAttribute("aria-pressed", "true");
      await expect(recommendedOption(log, "Anywhere")).toHaveAttribute(
        "aria-pressed",
        "false",
      );

      const skip = flagButton(log, "skipLabel", questionTexts.targetCompanies);
      await skip.focus();
      await page.keyboard.press("Space");
      await expect(skip).toHaveAttribute("aria-pressed", "true");

      const notSure = flagButton(log, "notSureLabel", questionTexts.seniority);
      await notSure.focus();
      await page.keyboard.press("Space");
      await expect(notSure).toHaveAttribute("aria-pressed", "true");
      await expect(
        log.getByText(
          card.answered
            .replace("{answered, number}", "1")
            .replace("{total, number}", "3"),
        ),
      ).toBeVisible();

      // Flagged questions mute their options in the text colour, which stays
      // readable: the scan holds that to the contrast the page requires.
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-brief-flagged-${String(viewport.width)}-axe`,
        page,
        testInfo,
      });

      harness.enqueue([{ text: ["Noted, thanks."] }]);
      const send = log.getByRole("button", { name: card.send });
      await send.focus();
      await page.keyboard.press("Enter");

      await expect(log.getByText(card.sentMessage)).toBeVisible();
      await expect(log).toContainText("Noted, thanks.");
      const versions = await readBriefVersions(chat, chatId);
      expect(versions.at(-1)).toMatchObject({
        location_any: "false",
        location_countries: "US",
        pending: null,
        seniority_reason: "unknown",
        seniority_status: "skipped",
        source: "member",
        target_reason: "no_preference",
        target_status: "skipped",
      });
      await expect(log.getByText(card.skipped)).toBeVisible();
      await expect(log.getByText(card.notSureAnswer)).toBeVisible();
    });
  }

  test("offers Skip and Not sure on every question of the card, and Enter presses them", async ({
    chat,
    page,
  }) => {
    const harness = await installChatTurnHarness(page, chat);
    const chatId = await startWithCard(chat);
    await openChat(page, chatId);
    const log = conversationLog(page);

    for (const text of Object.values(questionTexts)) {
      await expect(flagButton(log, "skipLabel", text)).toBeVisible();
      await expect(flagButton(log, "notSureLabel", text)).toBeVisible();
    }

    harness.enqueue([{ text: ["Skipped."] }]);
    const skip = flagButton(log, "skipLabel", questionTexts.seniority);
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(skip).toHaveAttribute("aria-pressed", "true");
    await log.getByRole("button", { name: card.send }).click();

    await expect(log.getByText(card.sentMessage)).toBeVisible();
    await expect(log).toContainText("Skipped.");
    const versions = await readBriefVersions(chat, chatId);
    expect(versions.at(-1)).toMatchObject({
      pending: null,
      seniority_reason: "no_preference",
      seniority_status: "skipped",
      source: "member",
    });
  });

  test("shows the answers rebuilt from the brief after a reload and reopens them to edit with the keyboard", async ({
    chat,
    page,
  }, testInfo) => {
    const harness = await installChatTurnHarness(page, chat);
    const chatId = await startWithCard(chat);
    await openChat(page, chatId);
    harness.enqueue([{ text: ["Noted."] }]);
    await conversationLog(page)
      .getByRole("button", { name: card.send })
      .click();
    await expect(conversationLog(page)).toContainText("Noted.");

    await page.reload();
    await expectHydrated(
      page.getByRole("textbox", { name: shell.composer.label }),
    );
    const log = conversationLog(page);
    await expect(
      log.getByRole("heading", { name: card.summaryTitle }),
    ).toBeVisible();
    const summary = log
      .getByRole("heading", { name: card.summaryTitle })
      .locator("xpath=ancestor::div[@data-slot='card'][1]");
    await expect(summary.getByText("Northwind Synthetic")).toBeVisible();
    const edit = log.getByRole("button", { name: card.edit });
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(log.getByRole("button", { name: card.send })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(log.getByRole("button", { name: card.send })).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expectNoAccessibilityViolations({
      attachmentName: `chat-sourcing-brief-3-${testInfo.title.replaceAll(" ", "-")}-axe`,
      page,
      testInfo,
    });
  });

  test("offers no way to answer an old card once the chat's focus moved to a Role with no brief", async ({
    chat,
    page,
  }) => {
    const chatId = await startWithCard(chat);
    await openChat(page, chatId);
    await expect(
      conversationLog(page).getByRole("button", { name: card.send }),
    ).toBeVisible();

    const [other] = await chat.queryOwner<{ id: string }>(
      "select id from app.roles where company_id = $1::uuid and id <> $2::uuid order by id limit 1",
      [chat.acme.companyId, chat.acmeRole.roleId],
    );
    expect(other).toBeDefined();
    await chat
      .queryOwner(
        "update app.agent_conversations set role_id = $2::uuid where id = $1::uuid",
        [chatId, other?.id],
      )
      .catch(() => undefined);
    const [moved] = await chat.queryOwner<{ role_id: string }>(
      "select role_id from app.agent_conversations where id = $1::uuid",
      [chatId],
    );
    expect(moved?.role_id).toBe(other?.id);

    await page.reload();
    await expectHydrated(
      page.getByRole("textbox", { name: shell.composer.label }),
    );
    const log = conversationLog(page);
    await expect(
      log.getByText(
        card.numbered
          .replace("{number, number}", "1")
          .replace("{question}", questionTexts.targetCompanies),
      ),
    ).toBeVisible();
    await expect(log.getByRole("button", { name: card.send })).toHaveCount(0);
    await expect(log.getByRole("button", { name: card.edit })).toHaveCount(0);
  });
});
