import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { expectHydrated } from "./hydration";
import { settleLatestRoleBrainJob } from "./role-brain-harness-client";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.toolResult.roleTranscript;
const roleBrainCopy = englishMessages.Product.Role.overview.brain;
const composerCopy = chatCopy.shell.composer;

type SeededRole = Readonly<{
  brainId: string;
  companyId: string;
  companyName: string;
  roleId: string;
  title: string;
}>;

type Seeded = Readonly<{
  chat: ChatFixture;
  role: SeededRole;
}>;

const test = authenticatedTest.extend<{ chat: ChatFixture; seeded: Seeded }>({
  chat: async ({ syntheticSession }, provide) => {
    const chat = await createChatFixture(syntheticSession);
    try {
      await provide(chat);
    } finally {
      await chat.dispose();
    }
  },
  // A Company and Role of its own with no Role Brain, so a first extraction is
  // the story. They are removed before the chat fixture is.
  seeded: async ({ chat }, provide) => {
    const role = await seedRole(chat);
    try {
      await provide({ chat, role });
    } finally {
      await removeRole(role);
    }
  },
});

// A fixture activates the one chat prompt itself when none is active, so these
// stories run one after another.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

/** Words that exist only in the transcript the Member submits on the card. */
function transcriptOf(token: string): string {
  return [
    `Hiring manager: We need a staff engineer, ${token}.`,
    "Hiring manager: The role is remote in Canada.",
  ].join("\n");
}

const askMessage = "here's the transcript, add it to the role and extract it:";

async function withOwner<T>(run: (owner: Client) => Promise<T>): Promise<T> {
  const owner = new Client({
    application_name: "provena_e2e_chat_role_transcript",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
  await owner.connect();
  try {
    return await run(owner);
  } finally {
    await owner.end().catch(() => undefined);
  }
}

async function seedRole(chat: ChatFixture): Promise<SeededRole> {
  const unique = randomUUID().slice(0, 8);
  const role = {
    brainId: randomUUID(),
    companyId: randomUUID(),
    companyName: `Transcript Synthetic ${unique}`,
    roleId: randomUUID(),
    title: "Staff Engineer",
  };
  await chat.queryOwner(
    `insert into app.companies(id, name, slug, time_zone, created_by_member_id)
     values ($1::uuid, $2, $3, 'UTC', $4::uuid)`,
    [
      role.companyId,
      role.companyName,
      `chat-transcript-${role.companyId}`,
      chat.actor.memberId,
    ],
  );
  await chat.queryOwner(
    `insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
     values ($1::uuid, $2::uuid, $3, 'active', 'UTC', $4::uuid)`,
    [role.roleId, role.companyId, role.title, chat.actor.memberId],
  );
  await chat.queryOwner(
    "insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)",
    [role.brainId, role.roleId],
  );
  return role;
}

/** Every row the stories leave on the Role, in the order the keys allow with checks off. */
async function removeRole(role: SeededRole): Promise<void> {
  await withOwner(async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      const transcripts =
        "(select id from app.intake_transcripts where role_id = $1::uuid)";
      const versions =
        "(select id from app.role_brain_versions where role_brain_id = $2::uuid)";
      const jobs = "(select id from app.job_runs where subject_id = $2::uuid)";
      const values = [role.roleId, role.brainId];
      await owner.query(
        `delete from app.audit_events
         where resource_id in ($1::uuid, $2::uuid)
            or resource_id in ${transcripts}
            or resource_id in ${jobs}`,
        values,
      );
      await owner.query(
        `delete from app.role_brain_item_evidence
         where role_brain_item_id in (
           select id from app.role_brain_items where role_brain_version_id in ${versions})`,
        values,
      );
      await owner.query(
        `delete from app.role_brain_items where role_brain_version_id in ${versions}`,
        values,
      );
      await owner.query(
        `delete from app.ai_run_sources where ai_run_id in (
           select (input_json ->> 'aiRunId')::uuid from app.job_runs
           where subject_id = $2::uuid)`,
        values,
      );
      await owner.query(
        `delete from app.ai_runs where id in (
           select (input_json ->> 'aiRunId')::uuid from app.job_runs
           where subject_id = $2::uuid)`,
        values,
      );
      await owner.query(
        "delete from app.outbox_events where aggregate_id = $2::uuid",
        values,
      );
      await owner.query(
        "delete from app.job_runs where subject_id = $2::uuid",
        values,
      );
      await owner.query(
        "delete from app.idempotency_records where scope like '%:' || $1::text",
        [role.roleId],
      );
      await owner.query(
        `delete from app.transcript_lines where transcript_id in ${transcripts}`,
        [role.roleId],
      );
      await owner.query(
        "delete from app.role_brain_versions where role_brain_id = $1::uuid",
        [role.brainId],
      );
      await owner.query(
        "delete from app.intake_transcripts where role_id = $1::uuid",
        [role.roleId],
      );
      await owner.query("delete from app.role_brains where id = $1::uuid", [
        role.brainId,
      ]);
      await owner.query(
        "delete from app.role_target_events where role_id = $1::uuid",
        [role.roleId],
      );
      await owner.query("delete from app.roles where id = $1::uuid", [
        role.roleId,
      ]);
      await owner.query("delete from app.companies where id = $1::uuid", [
        role.companyId,
      ]);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/** The agent's side of "add it to the role": the card, then plain words. */
async function askForTranscriptCard(
  chat: ChatFixture,
  role: SeededRole,
  actor = chat.actor,
): Promise<string> {
  const { conversationId } = await chat.worker.scriptedTurn({
    actor,
    conversationId: null,
    focus: { companyId: role.companyId, roleId: role.roleId },
    message: askMessage,
    script: [
      {
        toolCalls: [
          {
            input: { roleId: role.roleId },
            toolName: "roles_request_transcript",
          },
        ],
      },
      {
        text: [
          "Use the card to paste or upload it. I have not added anything.",
        ],
      },
    ],
  });
  return conversationId;
}

function card(page: Page) {
  return page.getByRole("group", { name: copy.label });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function openCard(page: Page, chatId: string) {
  await page.goto(`/chat/${chatId}`);
  const text = card(page).getByRole("textbox", { name: copy.pasteLabel });
  await expect(text).toBeVisible();
  await expectHydrated(text);
  return text;
}

async function count(
  chat: ChatFixture,
  sql: string,
  values: readonly unknown[],
): Promise<number> {
  const rows = await chat.queryOwner<{ count: number }>(sql, values);
  return rows[0]?.count ?? 0;
}

const transcriptCount = (chat: ChatFixture, role: SeededRole) =>
  count(
    chat,
    "select count(*)::int as count from app.intake_transcripts where role_id = $1::uuid",
    [role.roleId],
  );

const jobCount = (chat: ChatFixture, role: SeededRole) =>
  count(
    chat,
    `select count(*)::int as count from app.job_runs
     where subject_id = $1::uuid and job_type = 'generate-role-brain-v1'`,
    [role.brainId],
  );

/** How many stored rows of the chat's own tables, and the job's, hold the token. */
async function rowsHolding(
  chat: ChatFixture,
  role: SeededRole,
  chatId: string,
  token: string,
): Promise<Record<string, number>> {
  const like = `%${token}%`;
  const of = (sql: string, values: readonly unknown[]) =>
    count(chat, sql, values);
  return {
    agentMessages: await of(
      "select count(*)::int as count from app.agent_messages where conversation_id = $1::uuid and (text like $2 or coalesce(display_json::text, '') like $2 or coalesce(provider_state_json::text, '') like $2)",
      [chatId, like],
    ),
    agentProposals: await of(
      "select count(*)::int as count from app.agent_proposed_actions where conversation_id = $1::uuid and (payload_json::text like $2 or display_json::text like $2)",
      [chatId, like],
    ),
    agentToolCalls: await of(
      "select count(*)::int as count from app.agent_tool_calls where conversation_id = $1::uuid and (input_json::text like $2 or coalesce(result_json::text, '') like $2 or coalesce(model_result_json::text, '') like $2)",
      [chatId, like],
    ),
    auditEvents: await of(
      "select count(*)::int as count from app.audit_events where resource_id in ($1::uuid, $3::uuid) and (before_json::text like $2 or after_json::text like $2)",
      [role.roleId, like, role.brainId],
    ),
    jobs: await of(
      "select count(*)::int as count from app.job_runs where subject_id = $1::uuid and input_json::text like $2",
      [role.brainId, like],
    ),
    outbox: await of(
      "select count(*)::int as count from app.outbox_events where aggregate_id = $1::uuid and payload_json::text like $2",
      [role.brainId, like],
    ),
  };
}

test.describe("adding a transcript to a Role from the chat", () => {
  for (const viewport of viewports) {
    test(`adds the transcript, extracts the Role Brain and links to the Role at ${String(viewport.width)} px`, async ({
      page,
      seeded,
    }, testInfo) => {
      const { chat, role } = seeded;
      await page.setViewportSize(viewport);
      const token = `Quokka${randomUUID().slice(0, 8)}`;
      const chatId = await askForTranscriptCard(chat, role);

      const text = await openCard(page, chatId);
      const region = card(page);

      // The card names the Company and the Role and says what submitting does.
      await expect(
        region.getByRole("link", {
          name: `${role.title} at ${role.companyName}`,
        }),
      ).toHaveAttribute("href", `/roles/${role.roleId}`);
      await expect(region.getByText(copy.introExtract)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-transcript-form-${viewport.name}-axe`,
        page,
        testInfo,
      });

      // Starting from the Member's own words copies them into the box and
      // nothing is added until the Member submits.
      await region.getByRole("button", { name: copy.usePrompt }).click();
      await expect(text).toHaveValue(askMessage);
      expect(await transcriptCount(chat, role)).toBe(0);

      await text.fill(transcriptOf(token));
      const submit = region.getByRole("button", { name: copy.submitExtract });
      await expect(submit).toBeEnabled();
      await submit.focus();
      await page.keyboard.press("Enter");

      const extracting = region.getByRole("status").filter({
        hasText: copy.status.extractingGeneration.replace(
          "{version, number}",
          "1",
        ),
      });
      await expect(extracting).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        path: testInfo.outputPath(
          `role-transcript-extracting-${viewport.name}.png`,
        ),
      });

      // One transcript version and one extraction job, queued with its wake.
      expect(await transcriptCount(chat, role)).toBe(1);
      expect(await jobCount(chat, role)).toBe(1);
      expect(
        await count(
          chat,
          `select count(*)::int as count from app.outbox_events
           where aggregate_id = $1::uuid and status = 'pending'`,
          [role.brainId],
        ),
      ).toBe(1);

      // The text is on the Role and nowhere the agent or an event can read it.
      expect(
        await count(
          chat,
          "select count(*)::int as count from app.intake_transcripts where role_id = $1::uuid and raw_text like $2",
          [role.roleId, `%${token}%`],
        ),
      ).toBe(1);
      expect(await rowsHolding(chat, role, chatId, token)).toEqual({
        agentMessages: 0,
        agentProposals: 0,
        agentToolCalls: 0,
        auditEvents: 0,
        jobs: 0,
        outbox: 0,
      });
      const early = await page.request.get(
        `/api/roles/${role.roleId}/role-brain/status`,
      );
      expect(early.status()).toBe(200);
      expect(await early.text()).not.toContain(token);

      // The worker settles the job; the card follows and links to the Role.
      expect(await settleLatestRoleBrainJob(role.roleId, "full")).toEqual({
        outcome: "completed",
        providerRequestCount: 1,
      });
      await expect(
        region.getByText(
          copy.status.doneGeneration.replace(
            "{count, plural, one {# item} other {# items}}",
            "2 items",
          ),
        ),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        region.getByRole("link", { name: `Open ${role.title}` }),
      ).toHaveAttribute("href", `/roles/${role.roleId}`);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-transcript-done-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`role-transcript-done-${viewport.name}.png`),
      });

      // The route says where it stands in tokens and counts, never in text.
      const done = await page.request.get(
        `/api/roles/${role.roleId}/role-brain/status`,
      );
      const body = (await done.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        approval: "not_approved",
        currentVersionNumber: 1,
        itemCount: 2,
      });
      expect(JSON.stringify(body)).not.toContain(token);
      expect(JSON.stringify(body)).not.toContain("Synthetic must-have");
      expect(await rowsHolding(chat, role, chatId, token)).toMatchObject({
        agentToolCalls: 0,
        outbox: 0,
      });

      // The chat sent nothing of its own: the Member's one message is all.
      expect(
        await count(
          chat,
          "select count(*)::int as count from app.agent_turns where conversation_id = $1::uuid",
          [chatId],
        ),
      ).toBe(1);
    });
  }

  test("adds one transcript and queues one extraction for a double click", async ({
    page,
    seeded,
  }) => {
    const { chat, role } = seeded;
    const chatId = await askForTranscriptCard(chat, role);
    const text = await openCard(page, chatId);
    await text.fill(transcriptOf(`Quokka${randomUUID().slice(0, 8)}`));

    await card(page)
      .getByRole("button", { name: copy.submitExtract })
      .dblclick();

    await expect(
      card(page)
        .getByRole("status")
        .filter({ hasText: /^Transcript added/u }),
    ).toBeVisible();
    expect(await transcriptCount(chat, role)).toBe(1);
    expect(await jobCount(chat, role)).toBe(1);
  });

  test("words a worker failure, and Try extraction again queues one new job without a second transcript", async ({
    page,
    seeded,
  }, testInfo) => {
    const { chat, role } = seeded;
    const chatId = await askForTranscriptCard(chat, role);
    const text = await openCard(page, chatId);
    await text.fill(transcriptOf(`Quokka${randomUUID().slice(0, 8)}`));
    await card(page).getByRole("button", { name: copy.submitExtract }).click();
    await expect(card(page).getByRole("status")).toBeVisible();

    expect(
      await settleLatestRoleBrainJob(role.roleId, "provider_unavailable"),
    ).toMatchObject({ outcome: "failed" });

    const failed = card(page).getByRole("alert");
    await expect(failed).toContainText(copy.status.failedTitle, {
      timeout: 20_000,
    });
    await expect(failed).toContainText(
      roleBrainCopy.generation.errors.unavailable,
    );
    await expect(failed).not.toContainText("provider_unavailable");
    await expectNoAccessibilityViolations({
      attachmentName: "chat-role-transcript-failed-axe",
      page,
      testInfo,
    });
    expect(await transcriptCount(chat, role)).toBe(1);

    await failed.getByRole("button", { name: copy.status.retry }).click();
    await expect(
      card(page)
        .getByRole("status")
        .filter({ hasText: /^Transcript added/u }),
    ).toBeVisible();

    // The same transcript, a second job.
    expect(await transcriptCount(chat, role)).toBe(1);
    expect(await jobCount(chat, role)).toBe(2);

    expect(await settleLatestRoleBrainJob(role.roleId, "full")).toMatchObject({
      outcome: "completed",
    });
    await expect(
      card(page).getByText(/Role Brain extracted \(2 items\)/u),
    ).toBeVisible({ timeout: 20_000 });
  });

  test("shows a teammate reading a shared chat the card with no form, and records nothing", async ({
    page,
    seeded,
  }) => {
    const { chat, role } = seeded;
    const chatId = await askForTranscriptCard(chat, role, chat.teammateActor);
    const lock = await chat.queryOwner<{ lock_version: string }>(
      "select lock_version::text from app.agent_conversations where id = $1::uuid",
      [chatId],
    );
    await chat.worker.setVisibility({
      actor: chat.teammateActor,
      conversationId: chatId,
      expectedLockVersion: lock[0]?.lock_version ?? "0",
      visibility: "link",
    });

    await page.goto(`/chat/${chatId}`);

    await expect(
      card(page).getByText(copy.notOwner, { exact: true }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("textbox", { name: copy.pasteLabel }),
    ).toHaveCount(0);
    await expect(
      card(page).getByRole("button", { name: copy.submitExtract }),
    ).toHaveCount(0);
    expect(await transcriptCount(chat, role)).toBe(0);
    expect(await jobCount(chat, role)).toBe(0);
  });

  test("refuses a paste longer than a message in the composer instead of cutting it", async ({
    page,
    seeded,
  }) => {
    const { chat, role } = seeded;
    const chatId = await askForTranscriptCard(chat, role);
    await openCard(page, chatId);
    const box = page.getByRole("textbox", { name: composerCopy.label });
    await expectHydrated(box);

    await box.evaluate((element) => {
      const data = new DataTransfer();
      data.setData("text", "a".repeat(9_000));
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        }),
      );
    });

    await expect(
      page.getByRole("status").filter({ hasText: composerCopy.pasteTooLong }),
    ).toBeVisible();
    await expect(box).toHaveValue("");
  });
});
