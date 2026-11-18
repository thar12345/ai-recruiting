import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const notFound = englishMessages.AppState.notFound;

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

const acmeMessage = "Help with the Acme founding engineer role";

function sidebar(page: Page) {
  return page.getByRole("group", { name: shell.sidebar.chatsLabel });
}

async function expectNotFoundPage(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: notFound.title }),
  ).toBeVisible();
  await expect(page).toHaveTitle(notFound.documentTitle);
  await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/u,
  );
}

async function openHome(page: Page) {
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);
  return box;
}

async function waitForTurnRows(
  chat: ChatFixture,
  chatId: string,
  status: string,
) {
  await expect
    .poll(async () => {
      const rows = await chat.queryOwner<{ status: string }>(
        "select status from app.agent_turns where conversation_id = $1::uuid order by sequence desc limit 1",
        [chatId],
      );
      return rows[0]?.status;
    })
    .toBe(status);
}

test.describe("the pilot", () => {
  test("lands an enrolled Member on the chat after sign-in", async ({
    chat,
    page,
  }) => {
    await chat.enroll();

    await page.goto("/login");

    await expect(page).toHaveURL("/chat");
    await expect(
      page.getByRole("heading", { level: 1, name: shell.home.heading }),
    ).toBeVisible();
  });

  test("keeps everyone else on the roles page and answers not found for chat", async ({
    chat,
    page,
  }) => {
    await page.goto("/login");

    await expect(page).toHaveURL("/roles");

    await page.goto("/chat");
    await expectNotFoundPage(page);
    await page.goto(`/chat/${chat.titled.chatId}`);
    await expectNotFoundPage(page);
    await page.goto(`/chat/${chat.teammate.linkChatId}`);
    await expectNotFoundPage(page);
  });

  test("refuses a turn from a Member who is not enrolled", async ({
    chat,
    page,
  }) => {
    await page.goto("/roles");
    const status = await page.evaluate(async () => {
      const response = await fetch("/api/chat/turns", {
        body: JSON.stringify({
          conversationId: null,
          focus: null,
          idempotencyKey: crypto.randomUUID(),
          message: "Hello",
          retryOfTurnId: null,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      return response.status;
    });
    expect(status).toBe(404);
    const rows = await chat.queryOwner<{ count: string }>(
      "select count(*)::text as count from app.agent_messages where text = 'Hello'",
    );
    expect(rows[0]?.count).toBe("0");
  });
});

test.describe("the home", () => {
  test.beforeEach(async ({ chat }) => {
    await chat.enroll();
  });

  test("finds a Company beyond the first page by typing and says when none matches", async ({
    chat,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await chat.addFillerCompanies(60);
    await openHome(page);

    const company = page.getByRole("combobox", {
      exact: true,
      name: shell.focus.company,
    });
    await company.click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await expect(
      page.getByRole("option", { name: chat.acme.name }),
    ).toHaveCount(0);

    await company.fill(chat.acme.name);
    await page.getByRole("option", { name: chat.acme.name }).click();
    await expect(company).toHaveValue(chat.acme.name);
    await page
      .getByRole("combobox", { exact: true, name: shell.focus.role })
      .click();
    await expect(
      page.getByRole("listbox").getByRole("option", {
        name: chat.acmeRole.title,
      }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    await company.fill("No such company anywhere");
    await expect(page.getByText(shell.focus.companyEmpty)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(company).toHaveValue(chat.acme.name);
  });

  test("limits the Roles to the picked Company and starts a chat that sets the focus", async ({
    chat,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const harness = await installChatTurnHarness(page, chat);
    const box = await openHome(page);

    await page
      .getByRole("combobox", { exact: true, name: shell.focus.company })
      .click();
    await page.getByRole("option", { name: chat.acme.name }).click();
    await page
      .getByRole("combobox", { exact: true, name: shell.focus.role })
      .click();
    const roleOptions = page.getByRole("listbox").getByRole("option");
    await expect(
      roleOptions.filter({ hasText: "Founding Engineer" }),
    ).toHaveCount(1);
    await expect(roleOptions.filter({ hasText: " at " })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: shell.focus.clearCompany }).click();
    await expect(
      page.getByRole("combobox", { exact: true, name: shell.focus.company }),
    ).toHaveValue("");

    await expectNoAccessibilityViolations({
      attachmentName: "chat-home-1280-axe",
      page,
      testInfo,
    });

    harness.enqueue([
      {
        toolCalls: [
          {
            input: {
              companyId: chat.acme.companyId,
              roleId: chat.acmeRole.roleId,
            },
            toolName: "focus_set",
          },
          {
            input: { title: "Acme founding engineer" },
            toolName: "conversation_rename",
          },
        ],
      },
      {
        text: [`I set the focus to ${chat.acme.name}, ${chat.acmeRole.title}.`],
      },
    ]);
    await box.fill(acmeMessage);
    await box.press("Enter");

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    await expect(page.getByText(`Company: ${chat.acme.name}`)).toBeVisible();
    await expect(page.getByText(`Role: ${chat.acmeRole.title}`)).toBeVisible();
    const log = page.getByRole("log", { name: shell.conversation.logLabel });
    await expect(log).toContainText(
      `I set the focus to ${chat.acme.name}, ${chat.acmeRole.title}.`,
    );
    await expect(log).toContainText(acmeMessage);
    await expect(
      sidebar(page).getByRole("link", { name: "Acme founding engineer" }),
    ).toBeVisible();

    await page.reload();
    await expect(log).toContainText(acmeMessage);
    await expect(log).toContainText(
      `I set the focus to ${chat.acme.name}, ${chat.acmeRole.title}.`,
    );
    await expect(page.getByText(`Role: ${chat.acmeRole.title}`)).toBeVisible();

    const chatId = page.url().split("/").at(-1) ?? "";
    const turns = await chat.queryOwner<{ status: string }>(
      "select status from app.agent_turns where conversation_id = $1::uuid",
      [chatId],
    );
    expect(turns.map((turn) => turn.status)).toEqual(["succeeded"]);
    const tools = await chat.queryOwner<{ tool_name: string; status: string }>(
      "select tool_name, status from app.agent_tool_calls where conversation_id = $1::uuid order by ordinal",
      [chatId],
    );
    expect(tools).toEqual([
      { status: "ok", tool_name: "focus_set" },
      { status: "ok", tool_name: "conversation_rename" },
    ]);
    const stored = await chat.queryOwner<{
      company_id: string;
      role_id: string;
    }>(
      "select company_id, role_id from app.agent_conversations where id = $1::uuid",
      [chatId],
    );
    expect(stored[0]).toEqual({
      company_id: chat.acme.companyId,
      role_id: chat.acmeRole.roleId,
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-conversation-1280-axe",
      page,
      testInfo,
    });
  });

  test("fills the box from a suggestion and lists the active roles", async ({
    page,
  }) => {
    const box = await openHome(page);
    await page
      .getByRole("button", { name: shell.home.suggestions.attention })
      .click();
    await expect(box).toHaveValue(shell.home.suggestions.attention);
    await expect(box).toBeFocused();
    await expect(
      page.getByRole("region", { name: shell.home.activeRoles.heading }),
    ).toContainText("Founding Engineer");
    await expect(
      page.getByRole("region", { name: shell.home.waiting.heading }),
    ).toContainText(shell.home.waiting.empty);
  });
});

test.describe("history", () => {
  test.beforeEach(async ({ chat }) => {
    await chat.enroll();
  });

  test("finds a chat by its title or the Member's own words, never by a tool result", async ({
    chat,
    page,
  }) => {
    await openHome(page);
    const search = page.getByRole("searchbox", {
      name: shell.sidebar.searchLabel,
    });
    await expectHydrated(search);

    await search.fill(chat.titled.title);
    await expect(
      sidebar(page).getByRole("link", { name: chat.titled.title }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/chat$/u);

    await search.fill(chat.memberWords.token);
    await expect(sidebar(page).getByRole("link")).toHaveCount(1);
    await expect(
      sidebar(page).getByRole("link", { name: shell.sidebar.untitled }),
    ).toBeVisible();
    expect(page.url()).not.toContain(chat.memberWords.token);

    await search.fill(chat.toolResult.token);
    await expect(
      sidebar(page).getByText(shell.sidebar.searchEmpty),
    ).toBeVisible();
    await expect(sidebar(page).getByRole("link")).toHaveCount(0);
  });

  test("renames, archives, and restores a chat from the sidebar", async ({
    chat,
    page,
  }) => {
    await openHome(page);
    const label = (title: string) =>
      shell.sidebar.chatActions.replace("{title}", title);
    const actions = (title: string) =>
      sidebar(page).getByRole("button", { name: label(title) });
    const renamedTitle = "Updated synthetic search";
    const menu = actions(chat.titled.title);
    await expectHydrated(menu);
    await menu.click();
    await page
      .getByRole("menuitem", { name: shell.details.rename.title })
      .click();
    const rename = page.getByRole("dialog", {
      name: shell.details.rename.title,
    });
    await rename
      .getByRole("textbox", { name: shell.details.rename.label })
      .fill(renamedTitle);
    await rename
      .getByRole("button", { name: shell.details.rename.save })
      .click();
    await expect(rename.getByText(shell.details.saved)).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(
      page.getByRole("heading", { level: 1, name: renamedTitle }),
    ).toBeVisible();
    await actions(renamedTitle).click();
    await page
      .getByRole("menuitem", { name: shell.details.archive.archive })
      .click();
    const panel = page.getByRole("dialog", {
      name: shell.details.archive.archive,
    });
    await panel
      .getByRole("button", { name: shell.details.archive.archive })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: shell.details.archive.restore })
        .getByText(shell.details.saved),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(
      page.getByText(shell.conversation.archivedBanner),
    ).toBeVisible();
    await expect(
      sidebar(page).getByRole("link", { name: renamedTitle }),
    ).toHaveCount(0);
    await sidebar(page)
      .getByRole("button", { name: shell.sidebar.archived })
      .click();
    await expect(
      sidebar(page).getByRole("link", { name: renamedTitle }),
    ).toBeVisible();

    await actions(renamedTitle).click();
    await page
      .getByRole("menuitem", { name: shell.details.archive.restore })
      .click();
    await page
      .getByRole("dialog", { name: shell.details.archive.restore })
      .getByRole("button", { name: shell.details.archive.restore })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: shell.details.archive.archive })
        .getByText(shell.details.saved),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText(shell.conversation.archivedBanner)).toHaveCount(
      0,
    );
    await sidebar(page)
      .getByRole("button", { name: shell.sidebar.recent })
      .click();
    await expect(
      sidebar(page).getByRole("link", { name: renamedTitle }),
    ).toBeVisible();
  });
});

test.describe("sharing", () => {
  test("shows a teammate's link chat read-only and answers not found for a private one", async ({
    chat,
    page,
  }, testInfo) => {
    await chat.enroll();

    await page.goto(`/chat/${chat.teammate.linkChatId}`);

    await expect(
      page.getByRole("heading", { level: 1, name: chat.teammate.linkTitle }),
    ).toBeVisible();
    await expect(page.getByText(shell.conversation.readOnly)).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: shell.composer.label }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: shell.conversation.details }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: chatCopy.notices.interrupted.retry }),
    ).toHaveCount(0);
    await expect(page.getByRole("log")).toContainText("Shared answer.");
    await expectNoAccessibilityViolations({
      attachmentName: "chat-shared-axe",
      page,
      testInfo,
    });

    await page.goto(`/chat/${chat.teammate.privateChatId}`);
    await expectNotFoundPage(page);
  });
});

test.describe("stopping and retrying", () => {
  test.beforeEach(async ({ chat }) => {
    await chat.enroll();
  });

  test("stops a running answer from the keyboard", async ({ chat, page }) => {
    await page.goto(`/chat/${chat.running.chatId}`);
    const box = page.getByRole("textbox", { name: shell.composer.label });
    await expect(box).toBeVisible();
    await expectHydrated(box);
    const stop = page.getByRole("button", { name: shell.composer.stop });
    await expect(stop).toBeVisible();

    await box.focus();
    await page.keyboard.press("Tab");
    await expect(stop).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByText(chatCopy.notices.stopped)).toBeVisible();
    await waitForTurnRows(chat, chat.running.chatId, "cancelled");
    await expect(
      page.getByRole("button", { name: shell.composer.send }),
    ).toBeVisible();
  });

  test("retries an interrupted answer from the keyboard without a second message", async ({
    chat,
    page,
  }) => {
    const harness = await installChatTurnHarness(page, chat);
    harness.enqueue([{ text: ["Second try worked."] }]);
    await page.goto(`/chat/${chat.interrupted.chatId}`);
    await expect(
      page.getByText(chatCopy.notices.interrupted.message),
    ).toBeVisible();
    const retry = page.getByRole("button", {
      name: chatCopy.notices.interrupted.retry,
    });
    await expectHydrated(retry);

    await retry.focus();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("log")).toContainText("Second try worked.");
    expect(harness.retries).toEqual([chat.interrupted.turnId]);
    const members = await chat.queryOwner<{ count: string }>(
      "select count(*)::text as count from app.agent_messages where conversation_id = $1::uuid and author = 'member'",
      [chat.interrupted.chatId],
    );
    expect(members[0]?.count).toBe("1");
    await waitForTurnRows(chat, chat.interrupted.chatId, "succeeded");
  });
});

test.describe("the keyboard", () => {
  test("starts a chat, sends, and opens and closes the side panel with focus returned", async ({
    chat,
    page,
  }) => {
    await chat.enroll();
    const harness = await installChatTurnHarness(page, chat);
    harness.enqueue([{ text: ["Hello from the keyboard."] }]);
    await openHome(page);

    await page.getByRole("link", { name: shell.sidebar.newChat }).focus();
    await page.keyboard.press("Enter");
    const box = page.getByRole("textbox", { name: shell.composer.label });
    await expectHydrated(box);
    await box.focus();
    await page.keyboard.type("Hello there");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
    await expect(page.getByRole("log")).toContainText(
      "Hello from the keyboard.",
    );

    const details = page.getByRole("button", {
      name: shell.conversation.details,
    });
    await details.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", {
      name: shell.conversation.details,
    });
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(details).toBeFocused();
  });
});

test.describe("small screens and themes", () => {
  test.beforeEach(async ({ chat }) => {
    await chat.enroll();
  });

  test("opens and closes the sidebar drawer, fills the screen with the panel and never overflows", async ({
    chat,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/chat/${chat.titled.chatId}`);
    await expect(
      page.getByRole("heading", { level: 1, name: chat.titled.title }),
    ).toBeVisible();
    const trigger = page.getByRole("button", {
      name: englishMessages.Product.Shell.mobile.toggle,
    });
    await expectHydrated(trigger);

    await trigger.click();
    const drawer = page.getByRole("dialog", {
      name: englishMessages.Product.Shell.mobile.title,
    });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: shell.sidebar.newChat }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "chat-drawer-390-axe",
      page,
      testInfo,
    });
    await page
      .getByRole("button", {
        name: englishMessages.Product.Shell.mobile.close,
      })
      .click();
    await expect(drawer).toHaveCount(0);

    await page
      .getByRole("button", { name: shell.conversation.details })
      .click();
    const panel = page.getByRole("dialog", {
      name: shell.conversation.details,
    });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(389);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-panel-390-axe",
      page,
      testInfo,
    });
    await page.keyboard.press("Escape");

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    await page.goto("/chat");
    await expect(
      page.getByRole("heading", { level: 1, name: shell.home.heading }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-home-320-axe",
      page,
      testInfo,
    });
  });

  test("keeps the home legible in dark mode", async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openHome(page);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-home-dark-axe",
      page,
      testInfo,
    });
  });
});
