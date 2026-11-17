import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  readableJobDescriptionUrl,
  unreadableJobDescriptionUrl,
} from "./chat-job-descriptions";
import { installChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const picker = chatCopy.toolResult.roleChoice;
const draftCard = chatCopy.toolResult.roleDraft;
const roleCopy = englishMessages.Product.Role;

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

/** A chat already focused on the Company and no Role, as a search starts. */
async function startCompanyChat(chat: ChatFixture): Promise<string> {
  const seeded = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: chat.acme.companyId, roleId: null },
    message: "Let's work on Acme",
    script: [{ text: ["Ready when you are."] }],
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

function fill(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, value),
    template,
  );
}

async function countRoles(chat: ChatFixture, title: string): Promise<number> {
  const rows = await chat.queryOwner<{ count: string }>(
    "select count(*)::text as count from app.roles where company_id = $1::uuid and title = $2",
    [chat.acme.companyId, title],
  );
  return Number(rows[0]?.count ?? "0");
}

async function readToolCalls(chat: ChatFixture, chatId: string) {
  return chat.queryOwner<{
    result_kind: string | null;
    status: string;
    tool_name: string;
  }>(
    "select tool_name, status, result_kind from app.agent_tool_calls where conversation_id = $1::uuid order by ordinal",
    [chatId],
  );
}

test.describe("picking or creating the Role for a search", () => {
  for (const viewport of viewports) {
    test(`asks which Role a search is for and focuses the Role the Member picks at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startCompanyChat(chat);
      const box = await openChat(page, chatId);
      const log = conversationLog(page);

      harness.enqueue([
        { toolCalls: [{ input: {}, toolName: "roles_list_open" }] },
        { text: ["Which Role is this search for?"] },
      ]);
      await box.fill("find me a payments engineer");
      await box.press("Enter");

      await expect(log).toContainText("Which Role is this search for?");
      const roles = log.getByRole("list", { name: picker.label });
      const useAcme = roles.getByRole("button", {
        exact: true,
        name: fill(picker.useLabel, {
          status: chatCopy.roleStatus.active,
          title: chat.acmeRole.title,
        }),
      });
      await expect(useAcme).toBeVisible();
      await expect(
        roles.getByText(chatCopy.roleStatus.active, { exact: true }),
      ).toHaveCount(2);
      await expect(
        log.getByRole("button", { exact: true, name: picker.create }),
      ).toBeVisible();
      await expect(
        page.getByText(
          fill(shell.focus.roleLabel, { name: chat.acmeRole.title }),
        ),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-choice-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`role-choice-${viewport.name}.png`),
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
          ],
        },
        { text: [`Focused on ${chat.acmeRole.title}.`] },
      ]);
      await useAcme.click();

      await expect(log).toContainText(
        fill(picker.useMessage, {
          company: chat.acme.name,
          title: chat.acmeRole.title,
        }),
      );
      await expect(log).toContainText(`Focused on ${chat.acmeRole.title}.`);
      await expect(
        page.getByText(
          fill(shell.focus.roleLabel, { name: chat.acmeRole.title }),
        ),
      ).toBeVisible();

      const calls = await readToolCalls(chat, chatId);
      expect(calls).toEqual([
        {
          result_kind: "role_choice",
          status: "ok",
          tool_name: "roles_list_open",
        },
        {
          result_kind: "conversation_focus",
          status: "ok",
          tool_name: "focus_set",
        },
      ]);
      const stored = await chat.queryOwner<{
        company_id: string;
        focus_source: string;
        role_id: string;
      }>(
        "select company_id, role_id, focus_source from app.agent_conversations where id = $1::uuid",
        [chatId],
      );
      expect(stored[0]).toEqual({
        company_id: chat.acme.companyId,
        focus_source: "agent",
        role_id: chat.acmeRole.roleId,
      });
    });

    test(`creates a draft Role from a job description link, focuses it and links to it at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startCompanyChat(chat);
      const box = await openChat(page, chatId);
      const log = conversationLog(page);
      const title = `Payments Engineer ${randomUUID().slice(0, 8)}`;

      harness.enqueue([
        {
          toolCalls: [
            {
              input: {
                jobDescription: {
                  kind: "url",
                  url: readableJobDescriptionUrl,
                },
                title,
              },
              toolName: "roles_create_draft",
            },
          ],
        },
        { text: ["I created a draft Role."] },
      ]);
      await box.fill(
        `Create a Role called ${title} from ${readableJobDescriptionUrl}`,
      );
      await box.press("Enter");

      await expect(log).toContainText("I created a draft Role.");
      await expect(log.getByText(draftCard.label)).toBeVisible();
      const roleLink = log.getByRole("link", { exact: true, name: title });
      await expect(roleLink).toBeVisible();
      await expect(log.getByText(draftCard.undoHint)).toBeVisible();
      await expect(log.getByText(draftCard.focusMoved)).toBeVisible();
      await expect(
        page.getByText(fill(shell.focus.roleLabel, { name: title })),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-draft-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`role-draft-${viewport.name}.png`),
      });

      const created = await chat.queryOwner<{
        assigned_member_id: string;
        id: string;
        status: string;
        weekly_approval_target: number;
      }>(
        "select id, status, assigned_member_id, weekly_approval_target from app.roles where company_id = $1::uuid and title = $2",
        [chat.acme.companyId, title],
      );
      expect(created).toHaveLength(1);
      const roleId = created[0]?.id ?? "";
      expect(created[0]).toEqual({
        assigned_member_id: chat.actor.memberId,
        id: roleId,
        status: "draft",
        weekly_approval_target: 3,
      });
      await expect(roleLink).toHaveAttribute("href", `/roles/${roleId}`);

      const documents = await chat.queryOwner<{
        pasted_text: string | null;
        source_kind: string;
        source_url: string | null;
      }>(
        "select source_kind, source_url, pasted_text from app.job_description_versions where role_id = $1::uuid",
        [roleId],
      );
      expect(documents).toEqual([
        {
          pasted_text: null,
          source_kind: "url",
          source_url: readableJobDescriptionUrl,
        },
      ]);

      const calls = await readToolCalls(chat, chatId);
      expect(calls).toEqual([
        {
          result_kind: "role_draft",
          status: "ok",
          tool_name: "roles_create_draft",
        },
      ]);
      const audit = await chat.queryOwner<{
        agent_tool_call_id: string | null;
        agent_turn_id: string | null;
      }>(
        `select audit.agent_turn_id, audit.agent_tool_call_id
         from app.audit_events as audit
         where audit.resource_id = $1::uuid and audit.action = 'role.draft_created'`,
        [roleId],
      );
      const turn = await chat.queryOwner<{ id: string; tool_call_id: string }>(
        `select call.turn_id as id, call.id as tool_call_id
         from app.agent_tool_calls as call
         where call.conversation_id = $1::uuid`,
        [chatId],
      );
      expect(audit).toEqual([
        {
          agent_tool_call_id: turn[0]?.tool_call_id,
          agent_turn_id: turn[0]?.id,
        },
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
        role_id: roleId,
      });

      await log
        .getByRole("link", { name: fill(draftCard.openLabel, { title }) })
        .click();

      await expect(page).toHaveURL(`/roles/${roleId}`);
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(
        page.getByText(roleCopy.header.status.draft, { exact: true }),
      ).toBeVisible();
    });

    test(`refuses a link that cannot be read and creates no Role at ${String(viewport.width)} px`, async ({
      chat,
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const harness = await installChatTurnHarness(page, chat);
      const chatId = await startCompanyChat(chat);
      const box = await openChat(page, chatId);
      const log = conversationLog(page);
      const title = `Members Only Role ${randomUUID().slice(0, 8)}`;

      harness.enqueue([
        {
          toolCalls: [
            {
              input: {
                jobDescription: {
                  kind: "url",
                  url: unreadableJobDescriptionUrl,
                },
                title,
              },
              toolName: "roles_create_draft",
            },
          ],
        },
        { text: ["I could not read that link."] },
      ]);
      await box.fill(
        `Create a Role called ${title} from ${unreadableJobDescriptionUrl}`,
      );
      await box.press("Enter");

      await expect(log).toContainText("I could not read that link.");
      const refusal = log.getByText(
        chatCopy.notices.refused.jobDescriptionUnreadable,
      );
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
      // The Member reads a sentence, never the closed reason.
      await expect(log.getByText("login_required")).toHaveCount(0);
      await expect(log.getByText(draftCard.label)).toHaveCount(0);
      await expect(
        page.getByText(fill(shell.focus.roleLabel, { name: title })),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-refused-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`role-refused-${viewport.name}.png`),
      });

      expect(await countRoles(chat, title)).toBe(0);
      const drafts = await chat.queryOwner<{ count: string }>(
        "select count(*)::text as count from app.roles where company_id = $1::uuid and status = 'draft'",
        [chat.acme.companyId],
      );
      expect(drafts[0]?.count).toBe("0");
      const calls = await readToolCalls(chat, chatId);
      expect(calls).toEqual([
        {
          result_kind: "role_draft",
          status: "refused",
          tool_name: "roles_create_draft",
        },
      ]);
      const stored = await chat.queryOwner<{ role_id: string | null }>(
        "select role_id from app.agent_conversations where id = $1::uuid",
        [chatId],
      );
      expect(stored[0]?.role_id).toBeNull();
    });
  }
});
