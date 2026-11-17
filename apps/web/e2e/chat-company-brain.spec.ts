import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { createCompanyBrainFixture } from "./company-brain-fixture";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const brainCopy = chatCopy.toolResult.companyBrain;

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

/** A chat with no focus, the way a Member asks about a Company by name. */
async function startUnfocusedChat(chat: ChatFixture): Promise<string> {
  const seeded = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    message: "Let's talk about our Companies",
    script: [{ text: ["Which Company?"] }],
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

async function companyIdOf(chat: ChatFixture, slug: string): Promise<string> {
  const rows = await chat.queryOwner<{ id: string }>(
    "select id::text as id from app.companies where slug = $1",
    [slug],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Synthetic Company was not created.");
  return id;
}

async function readToolCalls(chat: ChatFixture, chatId: string) {
  return chat.queryOwner<{
    model_result_json: unknown;
    result_json: unknown;
    result_kind: string | null;
    status: string;
    tool_name: string;
  }>(
    `select tool_name, status, result_kind, result_json, model_result_json
     from app.agent_tool_calls
     where conversation_id = $1::uuid
     order by ordinal`,
    [chatId],
  );
}

async function countRoles(chat: ChatFixture, companyId: string) {
  const rows = await chat.queryOwner<{ count: string }>(
    "select count(*)::text as count from app.roles where company_id = $1::uuid",
    [companyId],
  );
  return Number(rows[0]?.count ?? "0");
}

test.describe("reading a Company Brain from chat for a Company with no Roles", () => {
  for (const viewport of viewports) {
    test(`answers from the Brain and draws its states and counts at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const fixture = await createCompanyBrainFixture(
        syntheticSession.ids.memberId,
        "machine",
      );
      const companyId = await companyIdOf(chat, fixture.slug);
      expect(await countRoles(chat, companyId)).toBe(0);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startUnfocusedChat(chat);
      const box = await openChat(page, chatId);
      const log = conversationLog(page);

      harness.enqueue([
        {
          toolCalls: [
            {
              input: { companyId, section: null },
              toolName: "companies_get_brain",
            },
          ],
        },
        { text: ["Its Company Brain is complete."] },
      ]);
      await box.fill(`What is in ${fixture.companyName}'s Company Brain?`);
      await box.press("Enter");

      await expect(log).toContainText("Its Company Brain is complete.");
      await expect(
        log.getByText(brainCopy.label, { exact: true }),
      ).toBeVisible();
      const companyLink = log.getByRole("link", {
        exact: true,
        name: fixture.companyName,
      });
      await expect(companyLink).toBeVisible();
      await expect(companyLink).toHaveAttribute(
        "href",
        `/companies/${fixture.slug}`,
      );
      await expect(
        log.getByText(brainCopy.contentState.completed, { exact: true }),
      ).toBeVisible();
      await expect(log.getByText("5 items in 5 sections")).toBeVisible();
      // The card says what exists, never what the Brain says.
      await expect(log.getByText("Persisted machine")).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-company-brain-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`company-brain-${viewport.name}.png`),
      });

      const calls = await readToolCalls(chat, chatId);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        result_kind: "company_brain",
        status: "ok",
        tool_name: "companies_get_brain",
      });
      // The model read masked Brain text, and neither it nor the screen's
      // stored result carries a source link, a source title or an id.
      const stored = JSON.stringify(calls[0]?.result_json);
      const modelSaw = JSON.stringify(calls[0]?.model_result_json);
      expect(modelSaw).toContain("Persisted machine what_they_do");
      for (const text of [stored, modelSaw]) {
        expect(text).not.toContain("example.com");
        expect(text).not.toContain("Source what_they_do");
        expect(text).not.toContain("stableKey");
        expect(text).not.toContain("itemId");
      }
      expect(await countRoles(chat, companyId)).toBe(0);

      await companyLink.click();

      await expect(page).toHaveURL(`/companies/${fixture.slug}`);
      await expect(
        page.getByRole("heading", { level: 1, name: fixture.companyName }),
      ).toBeVisible();
    });
  }

  test("says a Company with no Brain has none yet and that research has not started", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ height: 844, width: 390 });
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "rootless",
    );
    const companyId = await companyIdOf(chat, fixture.slug);
    const harness = await installChatTurnHarness(page, chat);
    const chatId = await startUnfocusedChat(chat);
    const box = await openChat(page, chatId);
    const log = conversationLog(page);

    harness.enqueue([
      {
        toolCalls: [
          {
            input: { companyId, section: null },
            toolName: "companies_get_brain",
          },
        ],
      },
      { text: ["That Company has no Brain yet."] },
    ]);
    await box.fill(`What is in ${fixture.companyName}'s Company Brain?`);
    await box.press("Enter");

    await expect(log).toContainText("That Company has no Brain yet.");
    await expect(
      log.getByText(brainCopy.contentState.absent, { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText(brainCopy.noItems, { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText(brainCopy.research.notStarted, { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-company-brain-absent-phone-axe",
      page,
      testInfo,
    });

    const calls = await readToolCalls(chat, chatId);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      result_kind: "company_brain",
      status: "ok",
      tool_name: "companies_get_brain",
    });
  });

  test("refuses a Company outside the chat's focus and draws no Brain", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "machine",
    );
    const companyId = await companyIdOf(chat, fixture.slug);
    const harness = await installChatTurnHarness(page, chat);
    const seeded = await chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId: null,
      focus: { companyId: chat.acme.companyId, roleId: null },
      message: "Let's work on Acme",
      script: [{ text: ["Ready when you are."] }],
    });
    const box = await openChat(page, seeded.conversationId);
    const log = conversationLog(page);

    harness.enqueue([
      {
        toolCalls: [
          {
            input: { companyId, section: null },
            toolName: "companies_get_brain",
          },
        ],
      },
      { text: ["I can only read the focused Company here."] },
    ]);
    await box.fill(`What is in ${fixture.companyName}'s Company Brain?`);
    await box.press("Enter");

    await expect(log).toContainText(
      "I can only read the focused Company here.",
    );
    const refusal = log.getByText(chatCopy.notices.refused.scopeMismatch);
    await expect(refusal).toBeHidden();
    const checked = log.getByRole("button", {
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
    await expect(log.getByText(brainCopy.label, { exact: true })).toHaveCount(
      0,
    );

    const calls = await readToolCalls(chat, seeded.conversationId);
    expect(calls.at(-1)).toMatchObject({
      result_kind: "company_brain",
      status: "refused",
      tool_name: "companies_get_brain",
    });
    expect(JSON.stringify(calls.at(-1))).not.toContain("Persisted machine");
  });
});
