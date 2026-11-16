import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const brief = chatCopy.sourcingBrief;
const question = brief.question;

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

/**
 * A chat on the Role with the agent's question already asked, as a search
 * starts: the agent reads the brief, looks companies up (the fixture's provider
 * answers a synthetic company, never a real one) and asks about the target
 * companies. The lookup tool needs the Exa gate, which only this seeded turn
 * opens; the answers the page sends need none.
 */
async function startWithQuestion(
  chat: ChatFixture,
  itemKey: "compensation" | "location" | "target_companies",
): Promise<string> {
  const roleId = chat.acmeRole.roleId;
  const asked = {
    compensation: {
      itemKey: "compensation",
      suggestions: null,
      whyAsking: "A pay range keeps the search to roles that can say yes.",
    },
    location: {
      itemKey: "location",
      suggestions: [{ label: "United States", providerCompanyId: null }],
      whyAsking: "Where the person lives decides who can be found.",
    },
    target_companies: {
      itemKey: "target_companies",
      suggestions: [
        {
          label: "Northwind Synthetic",
          providerCompanyId: "northwind-synthetic",
        },
      ],
      whyAsking: "Your search needs named employers to look at first.",
    },
  }[itemKey];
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
      {
        toolCalls: [
          { input: { ...asked, roleId }, toolName: "sourcing_ask_question" },
        ],
      },
      { text: ["I have one question before I can search."] },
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

async function readBriefVersions(chat: ChatFixture, chatId: string) {
  return chat.queryOwner<{
    answer: string | null;
    source: string;
    version_number: number;
  }>(
    `select version_number, source,
       brief_json #>> '{items,target_companies,answer,companies,0,providerCompanyId}' as answer
     from app.agent_sourcing_briefs
     where conversation_id = $1::uuid order by version_number`,
    [chatId],
  );
}

test.describe("asking for the search brief one question at a time", () => {
  for (const viewport of viewports) {
    test(`answers the question with the keyboard alone at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startWithQuestion(chat, "target_companies");
      await openChat(page, chatId);
      const log = conversationLog(page);

      await expect(
        log.locator("form").getByText(brief.item.targetCompanies),
      ).toBeVisible();
      await expect(
        log.getByText("Your search needs named employers to look at first."),
      ).toBeVisible();
      await expect(
        log.getByText(
          question.progress
            .replace("{number, number}", "1")
            .replace("{total, number}", "6"),
        ),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-brief-1-${testInfo.title.replaceAll(" ", "-")}-axe`,
        page,
        testInfo,
      });

      const chip = log.getByRole("button", { name: "Northwind Synthetic" });
      await chip.focus();
      await expect(chip).toBeFocused();
      await page.keyboard.press("Space");
      await expect(chip).toHaveAttribute("aria-pressed", "true");

      harness.enqueue([{ text: ["Thanks, that is noted."] }]);
      const submit = log.getByRole("button", { name: question.submit });
      await submit.focus();
      await page.keyboard.press("Enter");

      await expect(
        log.getByText("Target companies: Northwind Synthetic"),
      ).toBeVisible();
      await expect(log).toContainText("Thanks, that is noted.");
      const versions = await readBriefVersions(chat, chatId);
      expect(versions.at(-1)).toMatchObject({
        answer: "northwind-synthetic",
        source: "member",
      });
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-brief-2-${testInfo.title.replaceAll(" ", "-")}-axe`,
        page,
        testInfo,
      });
    });
  }

  test("offers Skip on an optional item and Any but no Skip on a required one", async ({
    chat,
    page,
  }) => {
    const harness = await installChatTurnHarness(page, chat);
    const required = await startWithQuestion(chat, "location");
    await openChat(page, required);
    const requiredLog = conversationLog(page);
    await expect(
      requiredLog.getByRole("button", { name: question.any }),
    ).toBeVisible();
    await expect(
      requiredLog.getByRole("button", { name: question.skip }),
    ).toHaveCount(0);

    const optional = await startWithQuestion(chat, "compensation");
    await openChat(page, optional);
    const log = conversationLog(page);
    harness.enqueue([{ text: ["Skipped."] }]);
    await log.getByRole("button", { name: question.skip }).focus();
    await page.keyboard.press("Enter");

    await expect(log.getByText("Skip Compensation.")).toBeVisible();
    await expect(log).toContainText("Skipped.");
    const rows = await chat.queryOwner<{ status: string }>(
      `select brief_json #>> '{items,compensation,status}' as status
       from app.agent_sourcing_briefs
       where conversation_id = $1::uuid order by version_number desc limit 1`,
      [optional],
    );
    expect(rows[0]?.status).toBe("skipped");
  });

  test("shows the answered item collapsed and reopens it to edit with the keyboard", async ({
    chat,
    page,
  }, testInfo) => {
    const harness = await installChatTurnHarness(page, chat);
    const chatId = await startWithQuestion(chat, "location");
    await openChat(page, chatId);
    const log = conversationLog(page);

    harness.enqueue([{ text: ["Any location, noted."] }]);
    await log.getByRole("button", { name: question.any }).click();
    await expect(log).toContainText("Any location, noted.");

    await page.reload();
    await expectHydrated(
      page.getByRole("textbox", { name: shell.composer.label }),
    );
    await expect(
      conversationLog(page).getByText(brief.status.answered, { exact: true }),
    ).toBeVisible();
    const edit = conversationLog(page).getByRole("button", {
      name: question.edit.replace("{item}", brief.item.location),
    });
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(
      conversationLog(page).getByRole("button", { name: question.submit }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      conversationLog(page).getByRole("button", { name: question.submit }),
    ).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: `chat-sourcing-brief-3-${testInfo.title.replaceAll(" ", "-")}-axe`,
      page,
      testInfo,
    });
  });

  test("offers no way to answer an old question once the chat's focus moved to a Role with no brief", async ({
    chat,
    page,
  }) => {
    const chatId = await startWithQuestion(chat, "target_companies");
    await openChat(page, chatId);
    await expect(
      conversationLog(page).getByRole("button", { name: question.submit }),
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
      log.getByText(brief.item.targetCompanies).first(),
    ).toBeVisible();
    await expect(
      log.getByRole("button", { name: question.submit }),
    ).toHaveCount(0);
    await expect(log.getByRole("button", { name: question.any })).toHaveCount(
      0,
    );
    await expect(log.getByLabel(question.freeTextLabel)).toHaveCount(0);
  });
});
