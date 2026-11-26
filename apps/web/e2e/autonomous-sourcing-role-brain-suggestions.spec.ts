import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  archiveRole,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import {
  closeSuggestionBehindThePage,
  createAutonomousSourcingSuggestionsRole,
  mustHaveText,
  readAutonomousSourcingSuggestionsEvidence,
  rejectionNote,
  type AutonomousSourcingSuggestionsRoleKind,
} from "./autonomous-sourcing-role-brain-suggestions-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const learnings = role.learnings;
const suggestions = learnings.suggestions;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  suggestionsRole: (
    kind: AutonomousSourcingSuggestionsRoleKind,
  ) => Promise<AutonomousSourcingRole>;
}>({
  suggestionsRole: async ({ syntheticSession }, provide) => {
    const created: AutonomousSourcingRole[] = [];
    await provide(async (kind) => {
      const target = await createAutonomousSourcingSuggestionsRole(
        syntheticSession.ids.memberId,
        kind,
      );
      created.push(target);
      return target;
    });
    // An archived Role leaves the list the other stories open.
    for (const target of created) await archiveRole(target.roleId);
  },
});

const learningsPath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}/learnings`;

const section = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: suggestions.title });

const openList = (page: Page): Locator =>
  section(page).getByRole("list", { exact: true, name: suggestions.openLabel });

const cards = (page: Page): Locator => openList(page).locator(":scope > li");

const says = (page: Page, sentence: string): Locator =>
  section(page).getByRole("status").filter({ hasText: sentence });

const mustHaveSentence =
  "Reviewers approved 5 people the judge read as missing the must-have “Five years running payment systems”.";
const pickSentence =
  "Reviewers rejected 5 people who met every must-have, giving “Changes jobs too often” as the reason.";

const dismissButton = (page: Page, subject: string): Locator =>
  section(page).getByRole("button", {
    exact: true,
    name: `Dismiss the suggestion about “${subject}”`,
  });

const doneButton = (page: Page, subject: string): Locator =>
  section(page).getByRole("button", {
    exact: true,
    name: `Mark the suggestion about “${subject}” as done`,
  });

async function openLearnings(page: Page, target: AutonomousSourcingRole) {
  await page.goto(learningsPath(target));
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await waitForLandmark(section(page));
  await expectHydrated(
    page.getByRole("button", {
      exact: true,
      name: learnings.add.submit,
    }),
  );
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Wait on the response that proves the write instead of sleeping. */
async function press(
  page: Page,
  target: AutonomousSourcingRole,
  button: Locator,
) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname.startsWith(
        `${listRoute}/${target.roleId}`,
      ),
  );
  await button.click();
  expect((await response).ok()).toBe(true);
}

test.describe("a Role's Role Brain suggestions", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test("shows an empty state, and no earlier suggestions, for a Role nothing was raised for", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("empty");
    await openLearnings(page, target);
    await expect(
      section(page).getByRole("heading", {
        level: 2,
        name: suggestions.title,
      }),
    ).toBeVisible();
    await expect(
      section(page).getByText(suggestions.empty.title),
    ).toBeVisible();
    await expect(openList(page)).toHaveCount(0);
    await expect(
      section(page).getByRole("button", { name: /Earlier suggestion/u }),
    ).toHaveCount(0);
    await expect(section(page).getByText(suggestions.editPending)).toHaveCount(
      0,
    );
  });

  test("shows an open must-have suggestion with its sentence, how to act on it and the decisions behind it", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("mustHave");
    await openLearnings(page, target);
    await expect(cards(page)).toHaveCount(1);
    const card = cards(page).first();
    await expect(
      card.getByText(mustHaveSentence, { exact: true }),
    ).toBeVisible();
    await expect(
      section(page).getByText(suggestions.howToAccept, { exact: true }),
    ).toBeVisible();
    await expect(
      section(page).getByText(suggestions.pauseNote, { exact: true }),
    ).toBeVisible();
    await card
      .getByRole("button", { exact: true, name: "Based on 5 decisions" })
      .click();
    const decisions = card.getByRole("list", {
      exact: true,
      name: learnings.decisions.listLabel,
    });
    await expect(decisions.getByRole("listitem")).toHaveCount(5);
    await expect(
      decisions.getByText(
        englishMessages.Product.AutonomousSourcing.role.review.aiRejected,
        {
          exact: true,
        },
      ),
    ).toHaveCount(5);
    await expect(
      decisions.getByText(learnings.decisions.approved, { exact: true }),
    ).toHaveCount(5);
    await expect(
      decisions.getByText("The judge said: Judged no", { exact: true }),
    ).toHaveCount(5);
    // Nothing on the card names a person.
    await expect(card.getByText(/Sugg Approved/u)).toHaveCount(0);
  });

  test("shows an open pick suggestion with the Member's note on a cited decision", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("pick");
    await openLearnings(page, target);
    const card = cards(page).first();
    await expect(card.getByText(pickSentence, { exact: true })).toBeVisible();
    await card
      .getByRole("button", { exact: true, name: "Based on 5 decisions" })
      .click();
    await expect(
      card.getByText(`Your note: ${rejectionNote}`, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("Reasons: Changes jobs too often", { exact: true }),
    ).toHaveCount(5);
    await expect(
      card.getByText("The judge said: Strong match", { exact: true }),
    ).toHaveCount(5);
    await expect(card.getByText(/Sugg Rejected/u)).toHaveCount(0);
  });

  test("links to the Role Overview, where the Role Brain is edited, and writes nothing", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("mustHave");
    await openLearnings(page, target);
    await cards(page)
      .first()
      .getByRole("link", {
        exact: true,
        name: `Change “${mustHaveText}” on the Role Overview`,
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`/roles/${target.roleId}$`, "u"));
    expect(
      await readAutonomousSourcingSuggestionsEvidence(target.roleId),
    ).toMatchObject({
      auditActions: [],
      suggestions: [{ lockVersion: 0, status: "open" }],
    });
  });

  test("dismisses a suggestion, which then reads under the earlier ones with who closed it", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("mustHave");
    await openLearnings(page, target);
    await press(page, target, dismissButton(page, mustHaveText));
    await expect(says(page, suggestions.saved.dismissed)).toBeVisible();
    await expect(
      section(page).getByText(suggestions.empty.title),
    ).toBeVisible();
    await expect(openList(page)).toHaveCount(0);
    await section(page)
      .getByRole("button", { exact: true, name: "Earlier suggestion (1)" })
      .click();
    const earlier = section(page).getByRole("list", {
      exact: true,
      name: suggestions.earlier.listLabel,
    });
    await expect(
      earlier.getByText(mustHaveSentence, { exact: true }),
    ).toBeVisible();
    await expect(
      earlier.getByText(suggestions.badges.dismissed, { exact: true }),
    ).toBeVisible();
    await expect(earlier.getByText(/^Dismissed by .+ on /u)).toBeVisible();
    await expect(earlier.getByRole("button")).toHaveCount(1);
    expect(
      await readAutonomousSourcingSuggestionsEvidence(target.roleId),
    ).toEqual({
      auditActions: ["autonomous_sourcing.role_brain_suggestion_resolved"],
      idempotencyRecords: 1,
      suggestions: [
        {
          evidenceCount: 5,
          kind: "approved_missing_must_have",
          lockVersion: 1,
          resolvedByMember: true,
          status: "dismissed",
          subject: "must_have:1",
        },
      ],
    });
  });

  test("marks a suggestion done the same way", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("pick");
    await openLearnings(page, target);
    await press(page, target, doneButton(page, "Changes jobs too often"));
    await expect(says(page, suggestions.saved.done)).toBeVisible();
    await expect(openList(page)).toHaveCount(0);
    await section(page)
      .getByRole("button", { exact: true, name: "Earlier suggestion (1)" })
      .click();
    const earlier = section(page).getByRole("list", {
      exact: true,
      name: suggestions.earlier.listLabel,
    });
    await expect(
      earlier.getByText(pickSentence, { exact: true }),
    ).toBeVisible();
    await expect(
      earlier.getByText(suggestions.badges.done, { exact: true }),
    ).toBeVisible();
    await expect(earlier.getByText(/^Marked done by .+ on /u)).toBeVisible();
    expect(
      await readAutonomousSourcingSuggestionsEvidence(target.roleId),
    ).toMatchObject({
      auditActions: ["autonomous_sourcing.role_brain_suggestion_resolved"],
      suggestions: [{ lockVersion: 1, resolvedByMember: true, status: "done" }],
    });
  });

  test("marks a suggestion the approved Role Brain left behind as out of date, with no action", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("outOfDate");
    await openLearnings(page, target);
    const card = cards(page).first();
    await expect(card.getByText(suggestions.badges.outOfDate)).toBeVisible();
    await expect(
      card.getByText(suggestions.outOfDate, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: /Dismiss|Mark the/u }),
    ).toHaveCount(0);
    await expect(card.getByRole("link")).toHaveCount(0);
    await expect(
      section(page).getByText(suggestions.howToAccept, { exact: true }),
    ).toHaveCount(0);
  });

  test("says a Role Brain edit is waiting for approval", async ({
    page,
    suggestionsRole,
  }) => {
    const target = await suggestionsRole("editPending");
    await openLearnings(page, target);
    await expect(
      section(page)
        .getByRole("status")
        .filter({ hasText: suggestions.editPending }),
    ).toBeVisible();
  });

  test("says a suggestion another Member closed was already closed, and writes nothing more", async ({
    page,
    suggestionsRole,
    syntheticSession,
  }) => {
    const target = await suggestionsRole("mustHave");
    await openLearnings(page, target);
    await closeSuggestionBehindThePage(
      target.roleId,
      syntheticSession.ids.memberId,
    );
    await press(page, target, dismissButton(page, mustHaveText));
    await expect(says(page, suggestions.errors.alreadyResolved)).toBeVisible();
    expect(
      await readAutonomousSourcingSuggestionsEvidence(target.roleId),
    ).toMatchObject({
      auditActions: [],
      idempotencyRecords: 0,
      suggestions: [{ lockVersion: 1, status: "dismissed" }],
    });
  });

  for (const width of [320, 390] as const) {
    test(`works at ${width}px with both kinds, their decisions and an earlier suggestion, and has no accessibility violations`, async ({
      page,
      suggestionsRole,
    }, testInfo) => {
      const target = await suggestionsRole("both");
      await page.setViewportSize({ width, height: 700 });
      await openLearnings(page, target);
      await expect(cards(page)).toHaveCount(2);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-suggestions-closed-${width}`,
        page,
        testInfo,
      });

      // Every card's decisions, open.
      for (const index of [0, 1]) {
        await cards(page)
          .nth(index)
          .getByRole("button", { exact: true, name: "Based on 5 decisions" })
          .click();
      }
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-suggestions-decisions-${width}`,
        page,
        testInfo,
      });

      // One dismissed, and the earlier suggestions open.
      await press(page, target, dismissButton(page, mustHaveText));
      await expect(says(page, suggestions.saved.dismissed)).toBeVisible();
      await section(page)
        .getByRole("button", { exact: true, name: "Earlier suggestion (1)" })
        .click();
      await expect(
        section(page).getByRole("list", {
          exact: true,
          name: suggestions.earlier.listLabel,
        }),
      ).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-suggestions-earlier-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width, empty and with a pending edit", async ({
    page,
    suggestionsRole,
  }, testInfo) => {
    const empty = await suggestionsRole("empty");
    await openLearnings(page, empty);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-suggestions-empty-desktop",
      page,
      testInfo,
    });
    const pending = await suggestionsRole("editPending");
    await openLearnings(page, pending);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-suggestions-pending-desktop",
      page,
      testInfo,
    });
  });
});
