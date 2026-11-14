import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import type { ChatFixture } from "./chat-fixture";
import type { ChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";

/**
 * The steps of the chat sourcing journey, one function each, so the journey
 * spec reads as the story and a later step can be added without rewriting the
 * ones before it. Every step drives the real page and the real tools through
 * the scripted-model harness: only the model is stood in for.
 */

const chatCopy = englishMessages.Product.Chat;
const shell = chatCopy.shell;
const picker = chatCopy.toolResult.roleChoice;
const brief = chatCopy.sourcingBrief;
const question = brief.question;

/** The Company and active Role the journey searches for. */
export type JourneyRole = Readonly<{
  companyId: string;
  companyName: string;
  roleId: string;
  roleTitle: string;
}>;

export type Journey = Readonly<{
  chat: ChatFixture;
  harness: ChatTurnHarness;
  page: Page;
  role: JourneyRole;
  testInfo: TestInfo;
  viewportName: string;
}>;

function fill(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, value),
    template,
  );
}

export function conversationLog(page: Page) {
  return page.getByRole("log", { name: shell.conversation.logLabel });
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** The state is accessible inside the conversation, fits the width and is kept as a screenshot. */
export async function checkState(journey: Journey, name: string) {
  const { page, testInfo, viewportName } = journey;
  await expectNoHorizontalOverflow(page);
  await expectNoAccessibilityViolations({
    attachmentName: `chat-sourcing-journey-${name}-${viewportName}-axe`,
    include: '[role="log"]',
    page,
    testInfo,
  });
  await page.screenshot({
    path: testInfo.outputPath(`sourcing-journey-${name}-${viewportName}.png`),
  });
}

/** One brief version, as the database holds it. */
export type StoredBriefVersion = Readonly<{
  answered: readonly string[];
  pending: string | null;
  source: string;
  version: number;
}>;

export async function readBriefVersions(
  chat: ChatFixture,
  chatId: string,
): Promise<readonly StoredBriefVersion[]> {
  const rows = await chat.queryOwner<{
    answered: string[] | null;
    pending: string | null;
    source: string;
    version_number: number;
  }>(
    `select version_number, source,
       brief_json #>> '{pendingQuestion,itemKey}' as pending,
       (select array_agg(item.key order by item.key)
        from jsonb_each(brief_json -> 'items') as item(key, value)
        where item.value ->> 'status' = 'answered') as answered
     from app.agent_sourcing_briefs
     where conversation_id = $1::uuid order by version_number`,
    [chatId],
  );
  return rows.map((row) => ({
    answered: row.answered ?? [],
    pending: row.pending,
    source: row.source,
    version: row.version_number,
  }));
}

/** Step 1. From the home, pick the Company and ask for a search; the chat opens on the Company. */
export async function startFromHome(journey: Journey): Promise<string> {
  const { harness, page, role } = journey;
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);

  await page.getByRole("combobox", { name: shell.focus.company }).click();
  await page.getByRole("option", { name: role.companyName }).click();

  harness.enqueue([
    { toolCalls: [{ input: {}, toolName: "roles_list_open" }] },
    { text: ["Which Role is this search for?"] },
  ]);
  await box.fill("Find me a payments engineer");
  await box.press("Enter");

  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
  await expect(
    page.getByText(fill(shell.focus.companyLabel, { name: role.companyName })),
  ).toBeVisible();
  return page.url().split("/").at(-1) ?? "";
}

/** Step 2. The Role choice card lists the Company's open Roles; picking one puts it in the header. */
export async function pickRole(journey: Journey): Promise<void> {
  const { harness, page, role } = journey;
  const log = conversationLog(page);
  await expect(log).toContainText("Which Role is this search for?");
  const roles = log.getByRole("list", { name: picker.label });
  const use = roles.getByRole("button", {
    exact: true,
    name: fill(picker.useLabel, {
      status: chatCopy.roleStatus.active,
      title: role.roleTitle,
    }),
  });
  await expect(use).toBeVisible();
  await expect(
    page.getByText(fill(shell.focus.roleLabel, { name: role.roleTitle })),
  ).toHaveCount(0);
  await checkState(journey, "role-choice");

  harness.enqueue([
    {
      toolCalls: [
        {
          input: { companyId: role.companyId, roleId: role.roleId },
          toolName: "focus_set",
        },
      ],
    },
    { text: [`Focused on ${role.roleTitle}.`] },
  ]);
  await use.click();

  await expect(log).toContainText(
    fill(picker.useMessage, {
      company: role.companyName,
      title: role.roleTitle,
    }),
  );
  await expect(log).toContainText(`Focused on ${role.roleTitle}.`);
  await expect(
    page.getByText(fill(shell.focus.roleLabel, { name: role.roleTitle })),
  ).toBeVisible();
}

type Suggestion = Readonly<{
  label: string;
  providerCompanyId: string | null;
}>;

type BriefQuestion = Readonly<{
  itemKey: string;
  /** The item's heading on the card. */
  title: string;
  /** What the card shows after the Member answered Any. */
  summary: string;
  suggestions: readonly Suggestion[] | null;
  /** The agent looks a company up first, which only an open Exa gate allows. */
  lookup: boolean;
  whyAsking: string;
}>;

const companyLookupQuery = "synthetic payments infrastructure startups";

/** The four required items, in the order the agent asks them; the Member answers each with Any. */
const requiredQuestions: readonly BriefQuestion[] = [
  {
    itemKey: "location",
    lookup: false,
    suggestions: [{ label: "United States", providerCompanyId: null }],
    summary: brief.summary.location.any,
    title: brief.item.location,
    whyAsking: "Where the person lives decides who can be found.",
  },
  {
    itemKey: "seniority",
    lookup: false,
    suggestions: [{ label: "Senior", providerCompanyId: null }],
    summary: brief.summary.seniority.any,
    title: brief.item.seniority,
    whyAsking: "Seniority decides who fits the role.",
  },
  {
    itemKey: "target_companies",
    lookup: true,
    suggestions: [
      {
        label: "Northwind Synthetic",
        providerCompanyId: "northwind-synthetic",
      },
    ],
    summary: brief.summary.companies.anyTarget,
    title: brief.item.targetCompanies,
    whyAsking: "Your search needs named employers to look at first.",
  },
  {
    itemKey: "excluded_companies",
    lookup: false,
    suggestions: null,
    summary: brief.summary.companies.anyExcluded,
    title: brief.item.excludedCompanies,
    whyAsking: "Companies to leave out keep the search clean.",
  },
];

/** The scripted turn in which the agent reads the brief and asks one question. */
function enqueueQuestion(journey: Journey, asked: BriefQuestion): void {
  const { harness, role } = journey;
  harness.enqueue(
    [
      {
        toolCalls: [
          { input: { roleId: role.roleId }, toolName: "sourcing_get_brief" },
          ...(asked.lookup
            ? [
                {
                  input: { numResults: 3, query: companyLookupQuery },
                  toolName: "company_lookup",
                },
              ]
            : []),
        ],
      },
      {
        toolCalls: [
          {
            input: {
              itemKey: asked.itemKey,
              roleId: role.roleId,
              suggestions: asked.suggestions,
              whyAsking: asked.whyAsking,
            },
            toolName: "sourcing_ask_question",
          },
        ],
      },
      { text: [`Question about ${asked.title}.`] },
    ],
    asked.lookup ? { openGates: ["exa_search"] } : undefined,
  );
}

/**
 * Step 3. The agent asks the four required items one at a time and the Member
 * answers each with Any from the card. Each answer saves a `member` brief
 * version through the real Server Action, then sends the answer as a message.
 * The brief ends ready: every required item answered, none pending.
 */
export async function answerRequiredQuestions(
  journey: Journey,
  chatId: string,
): Promise<void> {
  const { chat, harness, page } = journey;
  const log = conversationLog(page);
  const box = page.getByRole("textbox", { name: shell.composer.label });

  const [first, ...rest] = requiredQuestions;
  if (first === undefined) throw new Error("No brief question is defined.");
  enqueueQuestion(journey, first);
  await box.fill("Set up the search for this role");
  await box.press("Enter");

  const asks = [first, ...rest];
  for (const [index, asked] of asks.entries()) {
    const form = log.locator("form");
    await expect(form.getByText(asked.title, { exact: true })).toBeVisible();
    await expect(form.getByText(asked.whyAsking)).toBeVisible();
    await checkState(journey, `question-${asked.itemKey}`);

    const next = asks[index + 1];
    if (next === undefined) {
      harness.enqueue([
        {
          toolCalls: [
            {
              input: { roleId: journey.role.roleId },
              toolName: "sourcing_get_brief",
            },
          ],
        },
        {
          text: [
            "The brief is complete. Say the word and I will propose the search.",
          ],
        },
      ]);
    } else enqueueQuestion(journey, next);
    await form.getByRole("button", { exact: true, name: question.any }).click();
    await expect(
      log.getByText(fill(question.anyMessage, { item: asked.title })),
    ).toBeVisible();
  }

  await expect(log.getByText(brief.readyLine)).toHaveCount(1);
  await expect(log).toContainText("The brief is complete.");
  await expect(log.locator("form")).toHaveCount(0);
  await checkState(journey, "brief-ready");

  // The cards are rebuilt from the stored brief, not from what the page held.
  await page.reload();
  await expectHydrated(
    page.getByRole("textbox", { name: shell.composer.label }),
  );
  const reloaded = conversationLog(page);
  for (const asked of asks) {
    // A brief card above may repeat the words, so one match is enough.
    await expect(
      reloaded.getByText(asked.summary, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      reloaded.getByRole("button", {
        name: fill(question.edit, { item: asked.title }),
      }),
    ).toBeVisible();
  }

  expect(await readBriefVersions(chat, chatId)).toEqual([
    { answered: [], pending: "location", source: "agent", version: 1 },
    { answered: ["location"], pending: null, source: "member", version: 2 },
    {
      answered: ["location"],
      pending: "seniority",
      source: "agent",
      version: 3,
    },
    {
      answered: ["location", "seniority"],
      pending: null,
      source: "member",
      version: 4,
    },
    {
      answered: ["location", "seniority"],
      pending: "target_companies",
      source: "agent",
      version: 5,
    },
    {
      answered: ["location", "seniority", "target_companies"],
      pending: null,
      source: "member",
      version: 6,
    },
    {
      answered: ["location", "seniority", "target_companies"],
      pending: "excluded_companies",
      source: "agent",
      version: 7,
    },
    {
      answered: [
        "excluded_companies",
        "location",
        "seniority",
        "target_companies",
      ],
      pending: null,
      source: "member",
      version: 8,
    },
  ]);
}
