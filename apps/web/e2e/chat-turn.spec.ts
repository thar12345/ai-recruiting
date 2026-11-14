import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import {
  syntheticPersonalData,
  syntheticPersonalDataValues,
} from "@provena/testkit";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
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

// One chat prompt is active at a time, and a fixture activates its own when the
// database has none, so these stories run one after another.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

async function openHome(page: Page) {
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);
  return box;
}

function conversationLog(page: Page) {
  return page.getByRole("log", { name: shell.conversation.logLabel });
}

async function send(page: Page, text: string) {
  const box = await openHome(page);
  await box.fill(text);
  await box.press("Enter");
}

async function expectNoSidewaysScroll(page: Page, width: number) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
}

function conversationIdOf(page: Page): string {
  return page.url().split("/").at(-1) ?? "";
}

async function countMemberMessages(chat: ChatFixture, text: string) {
  const rows = await chat.queryOwner<{ count: string }>(
    "select count(*)::text as count from app.agent_messages where author = 'member' and text = $1",
    [text],
  );
  return Number(rows[0]?.count ?? "0");
}

test.describe("a chat turn", () => {
  test("sends a message, streams the reply and keeps it after a reload", async ({
    chat,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const harness = await installChatTurnHarness(page, chat);
    const message = `List the active roles at ${chat.acme.name} (${randomUUID().slice(0, 8)})`;
    const reply = `Here are the active roles at ${chat.acme.name}.`;
    // Held, because a route fulfils a body at once: the browser proof of "streams"
    // is the pending state, then the release, then the settled turn. The chunks
    // arriving one by one are proven in the route handler's own tests.
    const release = harness.enqueue(
      [
        {
          toolCalls: [
            {
              input: { companyId: chat.acme.companyId, status: null },
              toolName: "roles_list",
            },
          ],
        },
        { text: ["Here are ", "the active roles ", `at ${chat.acme.name}.`] },
      ],
      { held: true },
    );

    await send(page, message);

    await expect(
      page.getByRole("button", { exact: true, name: shell.composer.starting }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { exact: true, name: shell.composer.send }),
    ).toHaveCount(0);
    await expect(page).toHaveURL(/\/chat$/u);
    // The request is held before the doors: no turn has been started yet.
    expect(await countMemberMessages(chat, message)).toBe(0);

    release();

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    const log = conversationLog(page);
    await expect(log).toContainText(message);
    await expect(log).toContainText(reply);
    const roles = log.getByRole("list", {
      name: chatCopy.toolResult.roleList.labels.active,
    });
    await expect(
      roles.getByRole("link", { exact: true, name: chat.acmeRole.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: shell.composer.send }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: shell.composer.stop }),
    ).toHaveCount(0);

    await page.reload();
    await expect(log).toContainText(message);
    await expect(log).toContainText(reply);
    await expect(
      roles.getByRole("link", { exact: true, name: chat.acmeRole.title }),
    ).toBeVisible();

    const chatId = conversationIdOf(page);
    const turns = await chat.queryOwner<{ status: string }>(
      "select status from app.agent_turns where conversation_id = $1::uuid order by sequence",
      [chatId],
    );
    expect(turns.map((turn) => turn.status)).toEqual(["succeeded"]);
    const tools = await chat.queryOwner<{ status: string; tool_name: string }>(
      "select tool_name, status from app.agent_tool_calls where conversation_id = $1::uuid order by ordinal",
      [chatId],
    );
    expect(tools).toEqual([{ status: "ok", tool_name: "roles_list" }]);
    expect(await countMemberMessages(chat, message)).toBe(1);
  });

  test("tells the Member in words that an answer failed and retries it without a second message", async ({
    chat,
    page,
  }) => {
    const harness = await installChatTurnHarness(page, chat);
    harness.enqueue([
      { fail: { errorCode: "provider_unavailable", retryable: true } },
    ]);
    harness.enqueue([{ text: ["Second try worked."] }]);
    const message = `Which roles need attention? (${randomUUID().slice(0, 8)})`;

    await send(page, message);

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    const notice = page.getByText(shell.conversation.failedTitle);
    await expect(notice).toBeVisible();
    await expect(
      page.getByText(shell.conversation.failed.generic),
    ).toBeVisible();
    // The Member reads a sentence, never the closed code.
    await expect(page.getByText("provider_unavailable")).toHaveCount(0);
    const chatId = conversationIdOf(page);
    const failed = await chat.queryOwner<{ error_code: string; id: string }>(
      "select id, error_code from app.agent_turns where conversation_id = $1::uuid and status = 'failed'",
      [chatId],
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]?.error_code).toBe("provider_unavailable");
    const retry = page.getByRole("button", {
      exact: true,
      name: shell.conversation.failedRetry,
    });
    await expectHydrated(retry);

    await retry.click();

    await expect(conversationLog(page)).toContainText("Second try worked.");
    await expect(notice).toHaveCount(0);
    expect(harness.retries).toEqual([null, failed[0]?.id]);
    expect(await countMemberMessages(chat, message)).toBe(1);
    const turns = await chat.queryOwner<{ status: string }>(
      "select status from app.agent_turns where conversation_id = $1::uuid order by sequence",
      [chatId],
    );
    expect(turns.map((turn) => turn.status)).toEqual(["failed", "succeeded"]);
  });

  test("keeps the pending and the settled turn usable at phone width", async ({
    chat,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const harness = await installChatTurnHarness(page, chat);
    const reply = "Hello from a small screen.";
    const release = harness.enqueue([{ text: [reply] }], { held: true });

    await send(page, "Say hello");

    await expect(
      page.getByRole("button", { exact: true, name: shell.composer.starting }),
    ).toBeDisabled();
    await expectNoSidewaysScroll(page, 390);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-turn-pending-390-axe",
      page,
      testInfo,
    });

    release();

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    await expect(conversationLog(page)).toContainText(reply);
    await expectNoSidewaysScroll(page, 390);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-turn-settled-390-axe",
      page,
      testInfo,
    });
  });

  test("shows personal data where it belongs and keeps it out of the browser console and page errors", async ({
    chat,
    page,
  }) => {
    const canary = syntheticPersonalData;
    const consoleMessages: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (entry) => consoleMessages.push(entry.text()));
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const harness = await installChatTurnHarness(page, chat);
    harness.enqueue([
      { text: [`Noted ${canary.emailAddress}. `, canary.messageBody] },
    ]);

    await send(
      page,
      `Reach ${canary.emailAddress} or ${canary.phoneNumber} at ${canary.linkedInUrl}`,
    );

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    const log = conversationLog(page);
    await expect(log).toContainText(canary.messageBody);
    await expect(log).toContainText(canary.phoneNumber);
    await page.reload();
    await expect(log).toContainText(canary.emailAddress);
    await expect(log).toContainText(canary.messageBody);

    expect(pageErrors).toEqual([]);
    const console_ = consoleMessages.join("\n");
    for (const value of syntheticPersonalDataValues)
      expect(console_).not.toContain(value);
  });
});
