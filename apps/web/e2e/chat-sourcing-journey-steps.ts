import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  approvalTags,
  openApprovalDialog,
  submitApproval,
} from "./candidate-decision";
import type { ChatFixture } from "./chat-fixture";
import {
  countSearchRuns,
  moveRun,
  proposedSearches,
  readProposal,
  readStartedRun,
} from "./chat-proposal-fixture";
import type { ChatTurnHarness } from "./chat-turn-harness";
import { expectHydrated } from "./hydration";
import {
  exaCardRows,
  readRunRequirementId,
  settleExaScanRun,
} from "./sourcing-cards-fixture";
import { readCandidateDecisionContexts } from "./sourcing-fixture";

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
const proposalCopy = chatCopy.proposal;
const searchCopy = proposalCopy.sourcingSearch;
const jobCopy = chatCopy.job;
const panelCopy = chatCopy.packPanel;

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
    (text, [name, value]) =>
      text.replace(`{${name}}`, value).replace(`{${name}, number}`, value),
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
       (select string_agg(asked.question ->> 'itemKey', ',' order by asked.position)
        from jsonb_array_elements(brief_json #> '{pendingQuestion,questions}')
          with ordinality as asked(question, position)) as pending,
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

/** Step 1. From the home, search for the Company, pick it and ask for a search; the chat opens on the Company. */
export async function startFromHome(journey: Journey): Promise<string> {
  const { harness, page, role } = journey;
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);

  await page
    .getByRole("combobox", { exact: true, name: shell.focus.company })
    .fill(role.companyName);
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

type CardOption = Readonly<{
  /** A choice option's answer as the JSON of the item's own fields; null for a company. */
  answerJson: string | null;
  label: string;
  providerCompanyId: string | null;
  recommended: boolean;
}>;

type CardQuestion = Readonly<{
  itemKey: string;
  options: readonly CardOption[];
  quantifier: "any" | null;
  text: string;
}>;

type BriefCard = Readonly<{
  /** The agent looks a company up first, through a fake lookup that reaches no provider. */
  lookup: boolean;
  questions: readonly CardQuestion[];
}>;

const card = brief.question.card;
const companyLookupQuery = "synthetic payments infrastructure startups";

const northwindOption = (): CardOption => ({
  answerJson: null,
  label: "Northwind Synthetic",
  providerCompanyId: "northwind-synthetic",
  recommended: true,
});

/**
 * The two cards the agent asks. The first carries the items the search needs
 * most, each with its recommended answer already chosen, and the Member sends it
 * unchanged. The second asks which companies to leave out, and the Member skips.
 */
const cards: readonly BriefCard[] = [
  {
    lookup: true,
    questions: [
      {
        itemKey: "target_companies",
        options: [northwindOption()],
        quantifier: "any",
        text: "Which companies should I look at?",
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
        text: "Where should the person be based?",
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
        text: "What seniority should the person have?",
      },
    ],
  },
  {
    lookup: false,
    questions: [
      {
        itemKey: "excluded_companies",
        options: [northwindOption()],
        quantifier: "any",
        text: "Which companies should I leave out?",
      },
    ],
  },
];

/** The scripted turn in which the agent reads the brief and asks a card. */
function enqueueCard(journey: Journey, asked: BriefCard): void {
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
              questions: asked.questions.map((entry) => ({
                ...entry,
                recommendedFrom: {
                  roleBrainOrdinal: null,
                  section: null,
                  source: "agent",
                },
              })),
              roleId: role.roleId,
            },
            toolName: "sourcing_ask_question",
          },
        ],
      },
      { text: ["I have a few questions."] },
    ],
    asked.lookup ? { openGates: ["exa_search"] } : undefined,
  );
}

/**
 * Step 3. The agent asks two cards of questions. The Member sends the first with
 * every recommended answer as it is and skips the one question of the second.
 * Each Send answers saves one `member` brief version through the real Server
 * Action, then posts one short message. The brief ends ready: no card pending.
 */
export async function answerBriefCards(
  journey: Journey,
  chatId: string,
): Promise<void> {
  const { chat, harness, page } = journey;
  const log = conversationLog(page);
  const box = page.getByRole("textbox", { name: shell.composer.label });

  const [first, second] = cards;
  if (first === undefined || second === undefined) {
    throw new Error("The journey defines two cards.");
  }
  enqueueCard(journey, first);
  await box.fill("Set up the search for this role");
  await box.press("Enter");

  const form = log.locator("form");
  for (const [index, entry] of first.questions.entries()) {
    await expect(
      form.getByText(
        fill(card.numbered, {
          number: String(index + 1),
          question: entry.text,
        }),
      ),
    ).toBeVisible();
  }
  await expect(
    form.getByText(fill(card.answered, { answered: "3", total: "3" })),
  ).toBeVisible();
  await checkState(journey, "question-card");

  enqueueCard(journey, second);
  await form.getByRole("button", { exact: true, name: card.send }).click();
  await expect(log.getByText(card.sentMessage)).toHaveCount(1);

  const [skipped] = second.questions;
  if (skipped === undefined)
    throw new Error("The second card asks one question.");
  await expect(
    form.getByText(
      fill(card.numbered, { number: "1", question: skipped.text }),
    ),
  ).toBeVisible();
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
  await form
    .getByRole("button", {
      exact: true,
      name: fill(card.skipLabel, { question: skipped.text }),
    })
    .click();
  await form.getByRole("button", { exact: true, name: card.send }).click();
  await expect(log.getByText(card.sentMessage)).toHaveCount(2);

  // Earlier brief cards in the log may say it too: the newest one must.
  const newestBrief = log
    .getByRole("list", { name: brief.itemsLabel })
    .last()
    .locator("xpath=ancestor::*[@data-slot='card'][1]");
  await expect(
    newestBrief.getByText(brief.ready, { exact: true }),
  ).toBeVisible();
  await expect(log).toContainText("The brief is complete.");
  await expect(log.locator("form")).toHaveCount(0);
  await checkState(journey, "brief-ready");

  // The cards are rebuilt from the stored brief, not from what the page held.
  await page.reload();
  await expectHydrated(
    page.getByRole("textbox", { name: shell.composer.label }),
  );
  const reloaded = conversationLog(page);
  await expect(
    reloaded.getByRole("heading", { name: card.summaryTitle }),
  ).toHaveCount(2);
  for (const label of ["Northwind Synthetic", "Anywhere", "Any"]) {
    await expect(
      reloaded.getByText(label, { exact: true }).first(),
    ).toBeVisible();
  }
  const summaries = reloaded
    .getByRole("heading", { name: card.summaryTitle })
    .locator("xpath=ancestor::div[@data-slot='card'][1]");
  await expect(summaries.last().getByText(card.skipped)).toBeVisible();
  await expect(reloaded.getByRole("button", { name: card.edit })).toHaveCount(
    2,
  );

  expect(await readBriefVersions(chat, chatId)).toEqual([
    {
      answered: [],
      pending: "target_companies,location,seniority",
      source: "agent",
      version: 1,
    },
    {
      answered: ["location", "seniority", "target_companies"],
      pending: null,
      source: "member",
      version: 2,
    },
    {
      answered: ["location", "seniority", "target_companies"],
      pending: "excluded_companies",
      source: "agent",
      version: 3,
    },
    {
      answered: ["location", "seniority", "target_companies"],
      pending: null,
      source: "member",
      version: 4,
    },
  ]);
}

/** The people the finished search holds: three matches and two near misses. */
const foundPeople = Object.freeze([
  ...exaCardRows("Match Person", "match", 3),
  ...exaCardRows("Near Person", "near_miss", 2),
]);

/** The search the Member confirmed: its proposal, its run and the chat's first status card. */
export type ConfirmedSearch = Readonly<{
  proposalId: string;
  runId: string;
  runNumber: number;
}>;

/** The status card of search `number`, named by its heading. */
export function statusCard(page: Page, number: number): Locator {
  return page.getByRole("group", {
    exact: true,
    name: jobCopy.headingNumbered.replace("{number, number}", String(number)),
  });
}

function statusStep(page: Page, number: number, label: string): Locator {
  return statusCard(page, number)
    .getByRole("list", { name: jobCopy.stepsLabel })
    .getByRole("listitem")
    .filter({ hasText: label });
}

/**
 * Step 4. The Member agrees, the agent proposes the paid search once, and the
 * card says what it requires, runs and costs before anything is spent. The
 * Member confirms it from the card: the real executor starts one run and the
 * chat gets its status card, still queued.
 */
export async function confirmSearch(
  journey: Journey,
  chatId: string,
): Promise<ConfirmedSearch> {
  const { chat, harness, page, role } = journey;
  const log = conversationLog(page);
  const box = page.getByRole("textbox", { name: shell.composer.label });

  harness.enqueue(
    [
      {
        toolCalls: [
          {
            input: {
              compensationOverride: null,
              preferences: [],
              prompt: [
                {
                  source: "member",
                  text: "Synthetic payments engineers for a fintech company.",
                },
              ],
              roleId: role.roleId,
              variants: proposedSearches,
            },
            toolName: "sourcing_propose_search",
          },
        ],
      },
      { text: ["I proposed the search. Confirm the card to run it."] },
    ],
    { openGates: ["exa_search"] },
  );
  await box.fill("Yes, propose the search");
  await box.press("Enter");

  const card = log.getByRole("group", { name: searchCopy.heading });
  await expect(card.getByText(role.roleTitle)).toBeVisible();
  await expect(
    card.getByText("Synthetic payments engineers for a fintech company."),
  ).toBeVisible();
  // What goes to Exa stays behind the scenes: the card shows no search lines
  // and no requirement rows.
  for (const line of proposedSearches) {
    await expect(card.getByText(line.query)).toHaveCount(0);
  }
  await expect(card.getByText(/web search/u)).toHaveCount(0);
  await expect(card.getByRole("list", { name: /requirements/iu })).toHaveCount(
    0,
  );
  await expect(card.getByText("Spend cap $2.50")).toBeVisible();
  await expect(card.getByText("Looks for about 50 people")).toBeVisible();
  // Nothing is spent or started by a proposal, or by the Member saying yes.
  expect(await countSearchRuns(chat, role.roleId)).toBe(0);
  await checkState(journey, "proposal");

  const proposals = await chat.queryOwner<{ id: string }>(
    "select id from app.agent_proposed_actions where conversation_id = $1::uuid",
    [chatId],
  );
  expect(proposals).toHaveLength(1);
  const proposalId = proposals[0]?.id ?? "";

  const confirm = card.getByRole("button", {
    exact: true,
    name: searchCopy.approve,
  });
  await expectHydrated(confirm);
  await confirm.click();

  await expect(
    card.getByRole("status").filter({
      hasText: proposalCopy.state.executed.replace("{number, number}", "1"),
    }),
  ).toBeVisible();
  // Nothing runs a worker in this suite, so the search waits in the queue.
  await expect(statusStep(page, 1, jobCopy.steps.queued)).toContainText(
    jobCopy.stepState.current,
  );
  expect(await countSearchRuns(chat, role.roleId)).toBe(1);
  expect(await readProposal(chat, proposalId)).toMatchObject({
    confirmedBy: journey.chat.actor.memberId,
    outcomeCode: "run_requested",
    status: "executed",
  });
  await checkState(journey, "search-queued");
  return { proposalId, ...(await readStartedRun(chat, proposalId)) };
}

/**
 * Step 5. The search moves through its states and the card follows without a
 * reload, then the search settles through the worker's own doors with people
 * found, and the card says how it ended.
 */
export async function followSearchToDone(
  journey: Journey,
  search: ConfirmedSearch,
): Promise<void> {
  const { chat, page, role } = journey;
  // A reload fires `load` again; a refresh of the page's data does not.
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });

  await moveRun(chat, search.runId, { status: "running" });
  await expect(statusStep(page, 1, jobCopy.steps.searching)).toContainText(
    jobCopy.stepState.current,
    { timeout: 15_000 },
  );
  await moveRun(chat, search.runId, { scannedCount: 40, status: "running" });
  await expect(
    statusStep(
      page,
      1,
      jobCopy.steps.reading.replace(/\{.*\}/u, "40 profiles"),
    ),
  ).toContainText(jobCopy.stepState.current, { timeout: 15_000 });
  await moveRun(chat, search.runId, { scannedCount: 40, status: "evaluating" });
  await expect(statusStep(page, 1, jobCopy.steps.judging)).toContainText(
    jobCopy.stepState.current,
    { timeout: 15_000 },
  );
  await checkState(journey, "search-judging");

  // The worker claims a running search's page, so the state goes back to it
  // before the rows it found are written the way the worker writes them.
  await moveRun(chat, search.runId, { status: "running" });
  await settleExaScanRun(search.runId, foundPeople, {
    requirementId: await readRunRequirementId(search.runId),
  });

  const counts = await chat.queryOwner<{ matches: number }>(
    "select match_count as matches from app.sourcing_runs where id = $1::uuid",
    [search.runId],
  );
  const matches = counts[0]?.matches ?? 0;
  expect(matches).toBe(3);
  const card = statusCard(page, 1);
  await expect(card.locator('[data-slot="alert-description"]')).toContainText(
    `Done: ${String(matches)} matches`,
    { timeout: 15_000 },
  );
  await expect(
    card.getByRole("list", { name: jobCopy.stepsLabel }),
  ).toHaveCount(0);
  await expect(
    card.getByRole("link", { name: jobCopy.openCandidates }),
  ).toHaveAttribute("href", `/roles/${role.roleId}/candidates`);
  expect(loads).toBe(0);
  await checkState(journey, "search-done");
}

/** The panel docks beside the chat from 1280 px; below that it is a dialog. */
function isDocked(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= 1280;
}

/** The docked panel at desktop width, or the dialog the sheet is below it. */
function packPanel(page: Page, docked: boolean): Locator {
  return docked
    ? page.getByRole("complementary", { name: /^Run \d+ candidates$/u })
    : page.getByRole("dialog", { name: /^Run \d+ candidates$/u });
}

function candidateList(panel: Locator): Locator {
  return panel.getByRole("list", { name: panelCopy.listLabel });
}

function packTab(panel: Locator, name: string): Locator {
  return panel.getByRole("tab", { name });
}

function candidateHeading(panel: Locator, name: string): Locator {
  return panel.getByRole("heading", { level: 3, name });
}

/** Step 6. The finished search's status card opens its pack beside the chat, or over it on a phone. */
export async function openPack(journey: Journey): Promise<Locator> {
  const { page, testInfo, viewportName } = journey;
  const docked = isDocked(page);
  const open = statusCard(page, 1).getByRole("button", {
    name: jobCopy.openPack,
  });
  await expectHydrated(open);
  await open.click();

  const panel = packPanel(page, docked);
  await expect(candidateList(panel)).toBeVisible();
  await expect(packTab(panel, "Matches (3)")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(packTab(panel, "Near misses (2)")).toBeVisible();
  await expect(panel.locator('[aria-busy="true"]')).toHaveCount(0);
  if (docked) {
    // The chat stays usable beside the panel.
    await expect(
      page.getByRole("textbox", { name: shell.composer.label }),
    ).toBeEnabled();
  } else {
    const box = await panel.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(
      (page.viewportSize()?.width ?? 0) - 1,
    );
  }
  await expectNoHorizontalOverflow(page);
  await expectNoAccessibilityViolations({
    attachmentName: `chat-sourcing-journey-pack-${viewportName}-axe`,
    include: docked ? "#pack-panel" : '[role="dialog"]',
    page,
    testInfo,
  });
  await page.screenshot({
    path: testInfo.outputPath(`sourcing-journey-pack-${viewportName}.png`),
  });
  return panel;
}

/**
 * Step 7. The Member approves the first match with a reason: the row leaves
 * Matches, Approved grows by one, the stored decision names the chat, the turn
 * and the tool call that started the search, and the panel survives a reload.
 * The person is then on the Role's candidates.
 */
export async function approveFirstMatch(
  journey: Journey,
  chatId: string,
): Promise<void> {
  const { chat, page, role, testInfo, viewportName } = journey;
  const docked = isDocked(page);
  const panel = packPanel(page, docked);
  const first = candidateList(panel).getByRole("button", {
    name: /Match Person 1/u,
  });
  await expect(first).toBeVisible();

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.startsWith("/chat/"),
  );
  saved.catch(() => undefined);
  let dialog: Locator;
  if (docked) {
    // A opens the approve dialog from the list, with no pointer.
    await first.focus();
    await page.keyboard.press("a");
    dialog = page.getByRole("dialog", { name: /./u });
    await expect(dialog).toBeVisible();
  } else {
    await first.click();
    await expect(candidateHeading(panel, "Match Person 1")).toBeVisible();
    dialog = await openApprovalDialog(
      page,
      panel.getByRole("button", { exact: true, name: /^Approve/u }),
    );
  }
  await submitApproval(dialog, { tags: [approvalTags.strong_trajectory] });
  await expect(dialog).toBeHidden();
  await saved;

  await expect(packTab(panel, "Matches (2)")).toBeVisible();
  await expect(packTab(panel, "Decided (1)")).toBeVisible();
  await expect(
    candidateList(panel).getByRole("button", { name: /Match Person 1/u }),
  ).toHaveCount(0);

  const contexts = await readCandidateDecisionContexts(role.roleId);
  expect(contexts).toHaveLength(1);
  expect(contexts[0]).toMatchObject({
    band: "match",
    conversationId: chatId,
    proposedActionId: null,
    schemaVersion: 5,
    source: "member",
    view: "pack_panel",
  });
  const context = contexts[0] as Record<string, unknown>;
  const calls = await chat.queryOwner<{ id: string; turn_id: string }>(
    `select id, turn_id from app.agent_tool_calls
     where conversation_id = $1::uuid and tool_name = 'sourcing_propose_search'`,
    [chatId],
  );
  expect(calls).toHaveLength(1);
  expect(context["toolCallId"]).toBe(calls[0]?.id);
  expect(context["turnId"]).toBe(calls[0]?.turn_id);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath(`sourcing-journey-approved-${viewportName}.png`),
  });

  // The panel is in the URL, so a reload keeps it open on the same decisions.
  await page.reload();
  // A phone's panel comes back on the candidate it was showing, not the list.
  const reloaded = packPanel(page, docked);
  await expect(packTab(reloaded, "Decided (1)")).toBeVisible();
  await expect(packTab(reloaded, "Matches (2)")).toBeVisible();

  await page.goto(`/roles/${role.roleId}/candidates`);
  await expect(page.getByText("Match Person 1").first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
}
