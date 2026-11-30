import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  approvalTags,
  openApprovalDialog,
  submitApproval,
} from "./candidate-decision";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { expectHydrated } from "./hydration";
import {
  seedCompensationReview,
  clearCompensationReview,
  markFirstCompensationPending,
} from "./compensation-fixture";
import {
  cardsJudgedRequirementLabel,
  cardsRequirementLabel,
  exaCardDefaultLocation,
  exaCardDefaultTitle,
  exaCardRows,
  seedExaCardsChat,
  suppressRunResultPerson,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  createSourcingFixture,
  publishCandidacyByFullName,
  readCandidateDecisionChainByFullName,
  readCandidateDecisionContexts,
  readCriterionVerdictCorrections,
  readNewestRejectionFeedback,
  settleSourcingRunEvaluation,
  type SourcingFixture,
} from "./sourcing-fixture";
import type { SyntheticSession } from "./synthetic-member-session";

const copy = englishMessages.Product.Chat;
const panelCopy = copy.packPanel;
const compensationCopy = englishMessages.Product.Compensation;
const shell = copy.shell;
const rejection = englishMessages.Product.rejection;
const why = englishMessages.Product.Role.sourcing.results.why;
const experienceHeading =
  englishMessages.Product.Role.sourcing.candidateCard.experience;
const approveDialogCopy =
  englishMessages.Product.Role.sourcing.results.decision.approveDialog;
const switchCopy =
  englishMessages.Product.Role.sourcing.results.decision.switch;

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

// A fixture activates the one chat prompt itself when none is active, and the
// panel's stories decide candidates of their own Role, so they run in turn.
test.describe.configure({ mode: "serial" });

const desktop = { height: 900, width: 1440 } as const;
const phone = { height: 844, width: 390 } as const;

type PackChat = Readonly<{
  chatId: string;
  fixture: SourcingFixture;
  runId: string;
}>;

/**
 * A finished Exa search of a Role, and a chat of the Member's that read its
 * pack with `sourcing_get_pack`, so the pack card is in the transcript the way
 * the agent would have put it there.
 */
async function seedPackChat(
  chat: ChatFixture,
  session: SyntheticSession,
  rows: readonly ExaCardRow[],
  options: Readonly<{ alsoListRoles?: boolean; judged?: boolean }> = {},
): Promise<PackChat> {
  const fixture = await createSourcingFixture(session.ids.memberId);
  const cards = await seedExaCardsChat(
    fixture.roleId,
    fixture.memberId,
    rows,
    options,
  );
  if (options.judged === true) {
    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: Object.fromEntries(
        rows.map((_row, index) => [`p${String(index + 1)}`, "met"]),
      ),
    });
  }
  const seeded = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: fixture.companyId, roleId: fixture.roleId },
    message: "Show me the pack",
    script: [
      {
        toolCalls: [
          { input: { packId: cards.runId }, toolName: "sourcing_get_pack" },
          ...(options.alsoListRoles === true
            ? [
                {
                  input: { companyId: null, status: null },
                  toolName: "roles_list",
                },
              ]
            : []),
        ],
      },
      { text: ["Here is the pack."] },
    ],
  });
  return { chatId: seeded.conversationId, fixture, runId: cards.runId };
}

// A decodable 2x2 PNG, so the avatar image reaches data-status="loaded" only
// once the browser has rendered what the route served.
const photoImage = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGPUiFrAwMDAxMDAwMDAAAANSgEmo0LrwgAAAABJRU5ErkJggg==",
  "base64",
);
const loadedPhoto = 'img[data-slot="avatar-image"][data-status="loaded"]';

const sixPeople = [
  ...exaCardRows("Match Person", "match", 3),
  ...exaCardRows("Near Person", "near_miss", 2),
];

async function openChat(page: Page, chatId: string): Promise<void> {
  await page.goto(`/chat/${chatId}`);
  const box = page.getByRole("textbox", { name: shell.composer.label });
  await expect(box).toBeVisible();
  await expectHydrated(box);
}

function openButton(page: Page): Locator {
  return page.getByRole("button", {
    name: /^Open Candidate Pack for run \d+$/u,
  });
}

/** The docked panel at desktop width, or the dialog the sheet is below it. */
function panel(page: Page, docked: boolean): Locator {
  return docked
    ? page.getByRole("complementary", { name: /^Run \d+ candidates$/u })
    : page.getByRole("dialog", { name: /^Run \d+ candidates$/u });
}

function candidateList(panelRegion: Locator): Locator {
  return panelRegion.getByRole("list", { name: panelCopy.listLabel });
}

function tab(panelRegion: Locator, name: string): Locator {
  return panelRegion.getByRole("tab", { name });
}

async function openPanel(page: Page, docked: boolean): Promise<Locator> {
  const open = openButton(page);
  await expect(open).toBeVisible();
  await expectHydrated(open);
  await open.click();
  const region = panel(page, docked);
  await expect(candidateList(region)).toBeVisible();
  return region;
}

function candidateHeading(panelRegion: Locator, name: string): Locator {
  return panelRegion.getByRole("heading", { level: 3, name });
}

function decisionPost(page: Page) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname.startsWith("/chat/"),
  );
  response.catch(() => undefined);
  return response;
}

/** The panel reads at the chat column's split: 16px for what a Member reads, 13px for what sits beside it. */
const readingSize = "16px";
const bodySize = "13px";

async function expectListTypography(
  panelRegion: Locator,
  name: string,
): Promise<void> {
  const list = candidateList(panelRegion);
  await expect(list.getByText(name, { exact: true })).toHaveCSS(
    "font-size",
    readingSize,
  );
  await expect(
    list.getByText(exaCardDefaultTitle, { exact: true }).first(),
  ).toHaveCSS("font-size", bodySize);
}

async function expectDetailTypography(
  panelRegion: Locator,
  name: string,
): Promise<void> {
  await expect(candidateHeading(panelRegion, name)).toHaveCSS(
    "font-size",
    readingSize,
  );
  await expect(
    panelRegion
      .getByRole("group", { name: panelCopy.requirements })
      .getByText(cardsRequirementLabel),
  ).toHaveCSS("font-size", readingSize);
  await expect(
    panelRegion.getByText(exaCardDefaultLocation, { exact: true }),
  ).toHaveCSS("font-size", bodySize);
  await expect(
    panelRegion.getByRole("heading", { level: 4, name: experienceHeading }),
  ).toHaveCSS("font-size", readingSize);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("reviewing a pack beside the chat", () => {
  test("docks at desktop width, keeps the chat usable, decides with the keyboard and stores a version 5 context", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    // The chat stays usable beside the panel.
    const composer = page.getByRole("textbox", { name: shell.composer.label });
    await expect(composer).toBeEnabled();
    await expect(tab(region, "Matches (3)")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(tab(region, "Near misses (2)")).toBeVisible();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    // The saved experience reads after the panel opens; the picture waits for it.
    await expect(region.locator('[aria-busy="true"]')).toHaveCount(0);
    await expectListTypography(region, "Match Person 1");
    await expectDetailTypography(region, "Match Person 1");
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-desktop-1440.png"),
    });
    // At the narrowest docked width the panel still docks beside the chat.
    await page.setViewportSize({ height: 900, width: 1280 });
    await expect(panel(page, true)).toBeVisible();
    await expect(composer).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-desktop-1280.png"),
    });
    await page.setViewportSize(desktop);

    // J and K move through the list.
    const first = candidateList(region).getByRole("button", {
      name: /Match Person 1/u,
    });
    await first.focus();
    await page.keyboard.press("j");
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    await page.keyboard.press("k");
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();

    // Keys typed into the chat's composer are the Member's words, not shortcuts.
    await composer.fill("");
    await composer.pressSequentially("ajkr");
    await expect(composer).toHaveValue("ajkr");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await composer.fill("");

    // A opens the approve dialog; the Member picks a reason and confirms with it.
    await first.focus();
    await page.keyboard.press("a");
    const dialog = page.getByRole("dialog", { name: /./u });
    await expect(dialog).toBeVisible();
    const saved = decisionPost(page);
    await submitApproval(dialog, { tags: [approvalTags.strong_trajectory] });
    await expect(dialog).toBeHidden();
    await saved;

    // The row left Matches, Approved is one more, and the next candidate is shown.
    await expect(tab(region, "Matches (2)")).toBeVisible();
    await expect(tab(region, "Decided (1)")).toBeVisible();
    await expect(
      candidateList(region).getByRole("button", { name: /Match Person 1/u }),
    ).toHaveCount(0);
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();

    const contexts = await readCandidateDecisionContexts(seeded.fixture.roleId);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toMatchObject({
      band: "match",
      cardOrdinal: 1,
      cardsShown: 3,
      conversationId: seeded.chatId,
      proposedActionId: null,
      schemaVersion: 5,
      source: "member",
      view: "pack_panel",
    });
    const context = contexts[0] as Record<string, unknown>;
    expect(context.dwellMs).not.toBeNull();
    const calls = await chat.queryOwner<{ id: string; turn_id: string }>(
      `select id, turn_id from app.agent_tool_calls
       where conversation_id = $1::uuid and tool_name = 'sourcing_get_pack'`,
      [seeded.chatId],
    );
    expect(context.toolCallId).toBe(calls[0]?.id);
    expect(context.turnId).toBe(calls[0]?.turn_id);

    // The approved person is on the Role's candidates, and the panel offers outreach.
    await tab(region, "Decided (1)").click();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await expect(
      region.getByText(
        panelCopy.outreach.suggestion.replace("{count, number}", "1"),
      ),
    ).toBeVisible();
    await region.getByRole("link", { name: panelCopy.outreach.link }).click();
    await expect(page).toHaveURL(`/roles/${seeded.fixture.roleId}/outreach`);
    await page.goto(`/roles/${seeded.fixture.roleId}/candidates`);
    await expect(page.getByText("Match Person 1").first()).toBeVisible();
  });

  test("draws a sourced candidate's LinkedIn photo on the pack card, in the list and in the detail, and keeps initials for everyone else", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(desktop);
    await page.route("https://photos.example.test/**", (route) =>
      route.fulfill({ body: photoImage, contentType: "image/png" }),
    );
    const rows = sixPeople.map((row, index) =>
      index === 0
        ? { ...row, photoUrl: "https://photos.example.test/match-person-1.png" }
        : row,
    );
    const seeded = await seedPackChat(chat, syntheticSession, rows);
    await openChat(page, seeded.chatId);

    // The card's faces are read live, so the first one turns into the photo.
    const open = openButton(page);
    await expect(open).toBeVisible();
    const cardPhoto = open.locator(loadedPhoto);
    await expect(cardPhoto).toHaveCount(1);
    await expect(cardPhoto).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(cardPhoto).toHaveAttribute("alt", "");

    const region = await openPanel(page, true);
    const first = candidateList(region).getByRole("button", {
      name: /Match Person 1/u,
    });
    const listPhoto = first.locator(loadedPhoto);
    await expect(listPhoto).toHaveCount(1);
    await expect(listPhoto).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(listPhoto).toHaveAttribute("alt", "");
    await expect(first).toHaveAccessibleName(/^Match Person 1/u);

    const detail = region.locator("article").filter({
      has: page.getByRole("heading", { level: 3, name: "Match Person 1" }),
    });
    const detailPhoto = detail.locator(loadedPhoto);
    await expect(detailPhoto).toHaveCount(1);
    await expect(detailPhoto).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(detailPhoto).toHaveAttribute("alt", "");

    // A candidate without a photo keeps the initials, in the list and the detail.
    const second = candidateList(region).getByRole("button", {
      name: /Match Person 2/u,
    });
    await expect(second.locator("img")).toHaveCount(0);
    await expect(second).toContainText("M2");
    await second.click();
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    const secondDetail = region.locator("article").filter({
      has: page.getByRole("heading", { level: 3, name: "Match Person 2" }),
    });
    await expect(secondDetail.locator("img")).toHaveCount(0);
    await expect(secondDetail).toContainText("M2");

    await first.click();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await expect(region.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-photo-desktop-1440.png"),
    });
  });

  test("opens a pack to read, and decides nothing, when the URL names a tool call that never showed it", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople, {
      alsoListRoles: true,
    });
    // A call of the Member's own chat, in a turn it holds, but not the one that
    // read this pack: the URL is the Member's to edit, the server is the judge.
    const other = await chat.queryOwner<{ id: string }>(
      `select id from app.agent_tool_calls
       where conversation_id = $1::uuid and tool_name = 'roles_list'`,
      [seeded.chatId],
    );
    expect(other).toHaveLength(1);
    await page.goto(
      `/chat/${seeded.chatId}?pack=${seeded.runId}&role=${seeded.fixture.roleId}&call=${other[0]?.id ?? ""}`,
    );
    const region = panel(page, true);
    await expect(candidateList(region)).toBeVisible();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await expect(region.getByText(panelCopy.banner.noTurn)).toBeVisible();
    await expect(
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    ).toHaveCount(0);
    await expect(
      region.getByRole("button", { exact: true, name: /^Reject/u }),
    ).toHaveCount(0);
    expect(
      await readCandidateDecisionContexts(seeded.fixture.roleId),
    ).toHaveLength(0);
  });

  test("rejects with several reasons and a note, skips without writing, and keeps its place across a reload and Back", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    // Skip moves on and writes nothing.
    await region.getByRole("button", { name: /^Skip/u }).click();
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    expect(await readCandidateDecisionContexts(seeded.fixture.roleId)).toEqual(
      [],
    );

    // R rejects the chosen candidate with two standard reasons and a note.
    const second = candidateList(region).getByRole("button", {
      name: /Match Person 2/u,
    });
    await second.focus();
    await page.keyboard.press("r");
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    const tooSenior = dialog.getByRole("button", {
      name: rejection.standards.too_senior,
    });
    const tooJunior = dialog.getByRole("button", {
      name: rejection.standards.too_junior,
    });
    // Picking saves nothing: Save stays disabled until a reason is picked.
    const save = dialog.getByRole("button", { name: rejection.save });
    await expect(save).toBeDisabled();
    await tooSenior.click();
    await tooJunior.click();
    await expect(tooSenior).toHaveAttribute("aria-pressed", "true");
    await expect(tooJunior).toHaveAttribute("aria-pressed", "true");
    await expect(dialog).toBeVisible();
    expect(await readNewestRejectionFeedback(seeded.fixture.roleId)).toBeNull();
    await dialog
      .getByRole("textbox", { name: rejection.customLabel })
      .fill("Spent most of a career in leadership");
    const saved = decisionPost(page);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog).toBeHidden();
    await saved;
    await expect(tab(region, "Decided (1)")).toBeVisible();
    await expect(tab(region, "Matches (2)")).toBeVisible();
    const feedback = await readNewestRejectionFeedback(seeded.fixture.roleId);
    expect(feedback).toMatchObject({
      linked: true,
      reasonCode: "too_senior",
      reasonText: "Spent most of a career in leadership",
    });
    expect(feedback?.snapshot).toMatchObject({
      note: "Spent most of a career in leadership",
      schemaVersion: 2,
      sourceKind: "standard",
      sourceText: "Too senior; Too junior",
    });
    expect(feedback?.snapshot.reasons.map((reason) => reason.code)).toEqual([
      "too_senior",
      "too_junior",
    ]);

    // A reload keeps the tab and the candidate.
    await tab(region, "Decided (1)").click();
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    await page.reload();
    const reloaded = panel(page, true);
    await expect(candidateList(reloaded)).toBeVisible();
    await expect(tab(reloaded, "Decided (1)")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(candidateHeading(reloaded, "Match Person 2")).toBeVisible();

    // Back closes the panel it opened.
    await page.goBack();
    await expect(panel(page, true)).toHaveCount(0);
    await expect(openButton(page)).toBeVisible();
  });

  test("rejects with only text as a custom reason", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    const first = candidateList(region).getByRole("button", {
      name: /Match Person 1/u,
    });
    await first.focus();
    await page.keyboard.press("r");
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    const save = dialog.getByRole("button", { name: rejection.save });
    await expect(save).toBeDisabled();
    await dialog
      .getByRole("textbox", { name: rejection.customLabel })
      .fill("Wrong problem space");
    await expect(save).toBeEnabled();
    const saved = decisionPost(page);
    await save.click();
    await expect(dialog).toBeHidden();
    await saved;

    const feedback = await readNewestRejectionFeedback(seeded.fixture.roleId);
    expect(feedback).toMatchObject({
      linked: true,
      reasonCode: "custom",
      reasonText: "Wrong problem space",
    });
    expect(feedback?.snapshot).toMatchObject({
      note: null,
      reasons: [],
      schemaVersion: 2,
      sourceKind: "custom",
      sourceText: "Wrong problem space",
    });
  });

  test("confirms a rejection with Enter on a reason", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    const first = candidateList(region).getByRole("button", {
      name: /Match Person 1/u,
    });
    await first.focus();
    await page.keyboard.press("r");
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    const wrongIndustry = dialog.getByRole("button", {
      name: rejection.standards.wrong_industry,
    });
    // Space selects; Enter on a reason with nothing picked changes nothing.
    await wrongIndustry.focus();
    await page.keyboard.press("Enter");
    await expect(wrongIndustry).toHaveAttribute("aria-pressed", "false");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Space");
    await expect(wrongIndustry).toHaveAttribute("aria-pressed", "true");
    const saved = decisionPost(page);
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await saved;

    const feedback = await readNewestRejectionFeedback(seeded.fixture.roleId);
    expect(feedback).toMatchObject({
      linked: true,
      reasonCode: "wrong_industry",
      reasonText: null,
    });
    expect(feedback?.snapshot.reasons).toEqual([
      expect.objectContaining({ code: "wrong_industry", kind: "standard" }),
    ]);
  });

  test("stores a correction made in the verdict popover with the decision", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(
      chat,
      syntheticSession,
      exaCardRows("Match Person", "match", 2),
      { judged: true },
    );
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    await region
      .getByRole("button", {
        name: why.correction.disagreeFor.replace(
          "{label}",
          cardsJudgedRequirementLabel,
        ),
      })
      .click();
    await page.getByRole("radio", { name: why.verdict.not }).click();
    await page.getByRole("button", { name: why.correction.done }).click();

    const saved = decisionPost(page);
    const dialog = await openApprovalDialog(
      page,
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();
    await saved;

    expect(
      await readCriterionVerdictCorrections(seeded.fixture.roleId),
    ).toEqual([
      expect.objectContaining({
        action: "approve",
        humanVerdict: "not",
        sameDecision: true,
      }),
    ]);
    expect(await readCandidateDecisionContexts(seeded.fixture.roleId)).toEqual([
      expect.objectContaining({ schemaVersion: 5, view: "pack_panel" }),
    ]);

    // Escape closes the docked panel and focus returns to the control that opened it.
    await candidateList(region).getByRole("button").first().focus();
    await page.keyboard.press("Escape");
    await expect(panel(page, true)).toHaveCount(0);
    await expect(openButton(page)).toBeFocused();
  });

  test("labels a suppressed candidate and keeps an approved one who is suppressed later out of outreach", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(
      chat,
      syntheticSession,
      exaCardRows("Match Person", "match", 3),
    );
    await suppressRunResultPerson(
      seeded.fixture.roleId,
      seeded.fixture.memberId,
      "Match Person 3",
    );
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    // Before approval: the label is in the list and the candidate has no controls.
    await expect(
      candidateList(region).getByText(copy.labels.suppressed),
    ).toBeVisible();
    await candidateList(region)
      .getByRole("button", { name: /Match Person 3/u })
      .click();
    await expect(
      region.getByText(panelCopy.suppressed.undecided),
    ).toBeVisible();
    await expect(
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    ).toHaveCount(0);

    // Approve a candidate, then suppress them: the label appears and outreach
    // no longer counts them.
    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .click();
    const saved = decisionPost(page);
    const dialog = await openApprovalDialog(
      page,
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();
    await saved;
    await tab(region, "Decided (1)").click();
    await expect(
      region.getByText(
        panelCopy.outreach.suggestion.replace("{count, number}", "1"),
      ),
    ).toBeVisible();

    await suppressRunResultPerson(
      seeded.fixture.roleId,
      seeded.fixture.memberId,
      "Match Person 1",
    );
    await page.reload();
    const reloaded = panel(page, true);
    await expect(candidateList(reloaded)).toBeVisible();
    await expect(
      candidateList(reloaded).getByText(copy.labels.suppressed),
    ).toBeVisible();
    await expect(reloaded.getByText(panelCopy.outreach.blocked)).toBeVisible();
    await expect(
      reloaded.getByRole("link", { name: panelCopy.outreach.link }),
    ).toHaveCount(0);
  });

  test("passes axe with the panel open at desktop width", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    await openPanel(page, true);
    await expectNoAccessibilityViolations({
      attachmentName: "chat-pack-panel-desktop-axe",
      include: "#pack-panel",
      page,
      testInfo,
    });
  });
});

test.describe("the pack panel on a phone", () => {
  test("fills the screen, goes from the list to a candidate, approves and returns focus on close", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(phone);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, false);
    const box = await region.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(phone.width - 1);
    await expectNoHorizontalOverflow(page);
    await expectListTypography(region, "Match Person 2");
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-phone-390-list.png"),
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-pack-panel-phone-axe",
      include: '[role="dialog"]',
      page,
      testInfo,
    });

    // The list first; choosing a candidate shows them, and Back returns to the list.
    await candidateList(region)
      .getByRole("button", { name: /Match Person 2/u })
      .click();
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    await expect(candidateList(region)).toBeHidden();
    await expect(region.locator('[aria-busy="true"]')).toHaveCount(0);
    await expectDetailTypography(region, "Match Person 2");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-phone-390-detail.png"),
    });
    await region.getByRole("button", { name: panelCopy.backToList }).click();
    await expect(candidateList(region)).toBeVisible();

    await candidateList(region)
      .getByRole("button", { name: /Match Person 2/u })
      .click();
    const saved = decisionPost(page);
    const dialog = await openApprovalDialog(
      page,
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();
    await saved;
    await expect(tab(region, "Decided (1)")).toBeVisible();

    // Close returns focus to the control that opened the panel.
    await region.getByRole("button", { name: "Close" }).first().click();
    await expect(panel(page, false)).toHaveCount(0);
    await expect(openButton(page)).toBeFocused();
  });

  test("rejects with several reasons from the rejection dialog without overflowing", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(phone);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, false);
    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .click();
    await region.getByRole("button", { exact: true, name: /^Reject/u }).click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    for (const name of [
      rejection.standards.too_senior,
      rejection.standards.tenure_too_long,
      rejection.standards.already_done_exact_role,
    ])
      await dialog.getByRole("button", { name }).click();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-phone-390-reject-dialog.png"),
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-pack-panel-phone-reject-axe",
      include: '[role="dialog"]',
      page,
      testInfo,
    });
    const save = dialog.getByRole("button", { name: rejection.save });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeVisible();
    const saved = decisionPost(page);
    await save.click();
    await expect(dialog).toBeHidden();
    await saved;
    const feedback = await readNewestRejectionFeedback(seeded.fixture.roleId);
    expect(feedback?.snapshot.reasons.map((reason) => reason.code)).toEqual([
      "too_senior",
      "tenure_too_long",
      "already_done_exact_role",
    ]);
  });
});

test.describe("the pack panel as a sheet below the docked width", () => {
  test("moves and decides with the keyboard while the sheet holds focus", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ height: 800, width: 1024 });
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, false);

    // The hints the panel shows are true here: J and K move, A opens the dialog.
    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .click();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await expect(region.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-sheet-1024.png"),
    });
    await page.keyboard.press("j");
    await expect(candidateHeading(region, "Match Person 2")).toBeVisible();
    await page.keyboard.press("k");
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();
    await page.keyboard.press("a");
    const dialog = page.getByRole("dialog", {
      name: approveDialogCopy.title,
    });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(region).toBeVisible();
  });
});

/** The chosen candidate's detail, where their decision reads as one badge. */
function detailOf(panelRegion: Locator, name: string): Locator {
  return panelRegion.getByRole("article", { name });
}

/** Approves the chosen candidate through the panel and waits for the save. */
async function approveChosen(page: Page, region: Locator): Promise<void> {
  const saved = decisionPost(page);
  const dialog = await openApprovalDialog(
    page,
    region.getByRole("button", { exact: true, name: /^Approve/u }),
  );
  await submitApproval(dialog);
  await expect(dialog).toBeHidden();
  await saved;
}

test.describe("changing a decision in the pack panel", () => {
  test("changes an approval to a rejection and back on the decided tab, keeping every decision in the history, with no key that does it", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    const roleId = seeded.fixture.roleId;
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .click();
    await approveChosen(page, region);
    await tab(region, "Decided (1)").click();
    await expect(candidateHeading(region, "Match Person 1")).toBeVisible();

    // The change is a plain button; A and R open nothing on a decided candidate.
    const toRejected = region.getByRole("button", {
      name: switchCopy.toRejected,
    });
    await expect(toRejected).toBeVisible();
    await expect(
      region.getByRole("button", { exact: true, name: /^Approve/u }),
    ).toHaveCount(0);
    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .focus();
    await page.keyboard.press("r");
    await page.keyboard.press("a");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-desktop-1440-change-offer.png"),
    });

    const switched = decisionPost(page);
    await expectHydrated(toRejected);
    await toRejected.click();
    const rejectDialog = page.getByRole("dialog", {
      name: switchCopy.rejectDialog.title,
    });
    await expect(rejectDialog).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-desktop-1440-change-dialog.png"),
    });
    // A switch to rejected takes the reasons of a fresh rejection, and saves
    // with Save rather than on a pick.
    await rejectDialog
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await rejectDialog
      .getByRole("button", { name: rejection.standards.too_junior })
      .click();
    await expect(rejectDialog).toBeVisible();
    await rejectDialog.getByRole("button", { name: rejection.save }).click();
    await expect(rejectDialog).toBeHidden();
    await switched;
    await expect(
      detailOf(region, "Match Person 1").getByText(
        `Rejected \u00b7 ${rejection.standards.too_senior}; ${rejection.standards.too_junior}`,
      ),
    ).toBeVisible();
    const switchedFeedback = await readNewestRejectionFeedback(roleId);
    expect(switchedFeedback).toMatchObject({
      linked: true,
      reasonCode: "too_senior",
    });
    expect(switchedFeedback?.snapshot).toMatchObject({
      schemaVersion: 2,
      sourceText: "Too senior; Too junior",
    });
    expect(
      switchedFeedback?.snapshot.reasons.map((reason) => reason.code),
    ).toEqual(["too_senior", "too_junior"]);

    expect(
      await readCandidateDecisionChainByFullName(roleId, "Match Person 1"),
    ).toEqual({
      actions: [
        { action: "approve", replacedLater: true, replacesEarlier: false },
        { action: "reject", replacedLater: false, replacesEarlier: true },
      ],
      feedback: ["cpl_approval", "cpl_rejection"],
      history: "surfaced>cpl_approved>cpl_rejected",
      state: "cpl_rejected",
    });
    const contexts = await readCandidateDecisionContexts(roleId);
    expect(contexts).toHaveLength(2);
    expect(contexts[1]).toMatchObject({
      schemaVersion: 5,
      source: "member",
      view: "pack_panel",
    });

    // The reloaded page carries the fresh fence, so the change can be undone.
    const toApproved = region.getByRole("button", {
      name: switchCopy.toApproved,
    });
    await expect(toApproved).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-desktop-1440-changed.png"),
    });
    const back = decisionPost(page);
    await toApproved.click();
    const approveDialog = page.getByRole("dialog", {
      name: switchCopy.approveDialog.title,
    });
    await expect(approveDialog).toBeVisible();
    await submitApproval(approveDialog);
    await expect(approveDialog).toBeHidden();
    await back;
    await expect(
      detailOf(region, "Match Person 1").getByText(
        /^Approved \u00b7 Strong trajectory/u,
      ),
    ).toBeVisible();
    expect(
      await readCandidateDecisionChainByFullName(roleId, "Match Person 1"),
    ).toMatchObject({
      actions: [
        { action: "approve", replacedLater: true, replacesEarlier: false },
        { action: "reject", replacedLater: true, replacesEarlier: true },
        { action: "approve", replacedLater: false, replacesEarlier: true },
      ],
      history: "surfaced>cpl_approved>cpl_rejected>cpl_approved",
      state: "cpl_approved",
    });
  });

  test("says why when the candidate was published after the panel loaded, and changes nothing", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(desktop);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    const roleId = seeded.fixture.roleId;
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, true);

    await candidateList(region)
      .getByRole("button", { name: /Match Person 1/u })
      .click();
    await approveChosen(page, region);
    await tab(region, "Decided (1)").click();
    const toRejected = region.getByRole("button", {
      name: switchCopy.toRejected,
    });
    await expect(toRejected).toBeVisible();

    // A campaign publishes the candidate while the panel still shows the offer.
    await publishCandidacyByFullName(roleId, "Match Person 1");
    await expectHydrated(toRejected);
    await toRejected.click();
    const rejectDialog = page.getByRole("dialog", {
      name: switchCopy.rejectDialog.title,
    });
    await rejectDialog
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await rejectDialog.getByRole("button", { name: rejection.save }).click();
    const alert = region.getByRole("alert");
    await expect(alert).toContainText(switchCopy.errors.title);
    await expect(alert).toContainText(switchCopy.errors.published);
    await page.screenshot({
      path: testInfo.outputPath(
        "pack-panel-desktop-1440-published-refusal.png",
      ),
    });
    await expect(
      detailOf(region, "Match Person 1").getByText(/^Approved \u00b7/u),
    ).toBeVisible();

    expect(
      await readCandidateDecisionChainByFullName(roleId, "Match Person 1"),
    ).toEqual({
      actions: [
        { action: "approve", replacedLater: false, replacesEarlier: false },
      ],
      feedback: ["cpl_approval"],
      history: "surfaced>cpl_approved",
      state: "published",
    });

    // Once the panel reads the Candidacy again it offers no change at all.
    await page.reload();
    const reloaded = panel(page, true);
    await expect(candidateList(reloaded)).toBeVisible();
    await expect(
      reloaded.getByRole("button", { name: switchCopy.toRejected }),
    ).toHaveCount(0);
    await expect(
      reloaded.getByRole("button", { name: switchCopy.toApproved }),
    ).toHaveCount(0);
  });

  test("changes a rejection to an approval from the phone sheet and passes axe with the offer showing", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(phone);
    const seeded = await seedPackChat(chat, syntheticSession, sixPeople);
    const roleId = seeded.fixture.roleId;
    await openChat(page, seeded.chatId);
    const region = await openPanel(page, false);

    await candidateList(region)
      .getByRole("button", { name: /Match Person 2/u })
      .click();
    const rejected = decisionPost(page);
    const rejectTrigger = region.getByRole("button", {
      exact: true,
      name: /^Reject/u,
    });
    await expectHydrated(rejectTrigger);
    await rejectTrigger.click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await dialog
      .getByRole("button", { name: rejection.standards.too_junior })
      .click();
    await dialog.getByRole("button", { name: rejection.save }).click();
    await expect(dialog).toBeHidden();
    await rejected;
    await tab(region, "Decided (1)").click();
    await candidateList(region)
      .getByRole("button", { name: /Match Person 2/u })
      .click();

    const toApproved = region.getByRole("button", {
      name: switchCopy.toApproved,
    });
    await expect(toApproved).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath("pack-panel-phone-390-switch.png"),
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-pack-panel-phone-switch-axe",
      include: '[role="dialog"]',
      page,
      testInfo,
    });

    const switched = decisionPost(page);
    await toApproved.click();
    const approveDialog = page.getByRole("dialog", {
      name: switchCopy.approveDialog.title,
    });
    await expect(approveDialog).toBeVisible();
    await submitApproval(approveDialog, {
      tags: [approvalTags.exact_skill_match],
    });
    await expect(approveDialog).toBeHidden();
    await switched;
    await expect(
      detailOf(region, "Match Person 2").getByText(
        /^Approved \u00b7 Exact skill match/u,
      ),
    ).toBeVisible();
    expect(
      await readCandidateDecisionChainByFullName(roleId, "Match Person 2"),
    ).toMatchObject({
      actions: [
        { action: "reject", replacedLater: true, replacesEarlier: false },
        { action: "approve", replacedLater: false, replacesEarlier: true },
      ],
      feedback: ["cpl_rejection", "cpl_approval"],
      state: "cpl_approved",
    });
  });
});

test.describe("compensation on sourced candidate cards", () => {
  test.use({ video: "on" });
  for (const viewport of [desktop, phone]) {
    test(`shows estimates and reveals above-budget candidates at ${viewport.width}px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({
        colorScheme: viewport.width === phone.width ? "dark" : "light",
      });
      const seeded = await seedPackChat(
        chat,
        syntheticSession,
        exaCardRows("Comp Candidate", "match", 4),
      );
      try {
        await seedCompensationReview(seeded.fixture.roleId, seeded.runId);
        await markFirstCompensationPending(seeded.fixture.roleId, seeded.runId);
        await openChat(page, seeded.chatId);
        const region = await openPanel(page, viewport.width === desktop.width);
        const matchesTab = panelCopy.tabs.matches.replace(
          "{count, number}",
          "3",
        );
        const aboveBudgetTab = panelCopy.tabs.aboveBudget.replace(
          "{count, number}",
          "1",
        );
        await expect(tab(region, matchesTab)).toBeVisible();
        await expect(tab(region, aboveBudgetTab)).toBeVisible();
        await candidateList(region)
          .getByRole("button", { name: /Comp Candidate 1/u })
          .click();
        await expect(
          region.getByRole("region", {
            name: compensationCopy.title,
          }),
        ).toBeVisible();
        await expect(region.getByText(compensationCopy.pending)).toBeVisible();
        await seedCompensationReview(seeded.fixture.roleId, seeded.runId);
        await region
          .getByRole("button", { name: compensationCopy.refresh, exact: true })
          .click();
        await expect(
          region.getByText(
            compensationCopy.comparison.below_band.replace(
              "{basis}",
              compensationCopy.components.total,
            ),
          ),
        ).toBeVisible();
        await expect(
          region
            .getByText(
              compensationCopy.range
                .replace("{min}", "CAD 140,000")
                .replace("{max}", "CAD 180,000"),
            )
            .first(),
        ).toBeVisible();
        await testInfo.attach(`compensation-${viewport.width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        if (viewport.width !== desktop.width)
          await region
            .getByRole("button", { name: panelCopy.backToList })
            .click();
        await tab(region, aboveBudgetTab).click();
        await candidateList(region)
          .getByRole("button", { name: /Comp Candidate 3/u })
          .click();
        await expect(
          region.getByText(
            compensationCopy.comparison.above_budget.replace(
              "{basis}",
              compensationCopy.components.total,
            ),
          ),
        ).toBeVisible();
        await testInfo.attach(`above-budget-${viewport.width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `compensation-${viewport.width}-axe`,
          page,
          testInfo,
        });
      } finally {
        await clearCompensationReview(seeded.fixture.roleId);
      }
    });
  }
});
