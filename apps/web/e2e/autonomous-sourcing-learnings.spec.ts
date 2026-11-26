import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  agentLearningTexts,
  createAutonomousSourcingLearningsRole,
  readAutonomousSourcingLearningsEvidence,
  writeCompetingLearningsVersion,
  type AutonomousSourcingLearningsRole,
} from "./autonomous-sourcing-learnings-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const learnings = role.learnings;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  agentRole: AutonomousSourcingLearningsRole;
  emptyRole: AutonomousSourcingLearningsRole;
  fullRole: AutonomousSourcingLearningsRole;
}>({
  agentRole: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingLearningsRole(
        syntheticSession.ids.memberId,
        "agent",
      ),
    );
  },
  emptyRole: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingLearningsRole(
        syntheticSession.ids.memberId,
        "empty",
      ),
    );
  },
  fullRole: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingLearningsRole(
        syntheticSession.ids.memberId,
        "full",
      ),
    );
  },
});

/** A catalog sentence with its `{line, number, integer}` argument filled in. */
const forLine = (template: string, line: number): string =>
  template.replace("{line, number, integer}", String(line));

const learningsLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.learnings });

const region = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: learnings.title });

/** The learnings, one item each, without the decisions listed inside them. */
const lines = (page: Page): Locator =>
  region(page)
    .getByRole("list", { exact: true, name: learnings.listLabel })
    .locator(":scope > li");

const says = (page: Page, sentence: string): Locator =>
  page.getByRole("status").filter({ hasText: sentence });

const addBox = (page: Page): Locator =>
  region(page).getByRole("textbox", { exact: true, name: learnings.add.label });

const addButton = (page: Page): Locator =>
  region(page).getByRole("button", { exact: true, name: learnings.add.submit });

const editButton = (page: Page, line: number): Locator =>
  page.getByRole("button", {
    exact: true,
    name: forLine(learnings.edit.actionLabel, line),
  });

const deleteButton = (page: Page, line: number): Locator =>
  page.getByRole("button", {
    exact: true,
    name: forLine(learnings.delete.actionLabel, line),
  });

async function openLearnings(
  page: Page,
  target: AutonomousSourcingLearningsRole,
) {
  await page.goto(`${listRoute}/${target.roleId}/learnings`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await waitForLandmark(region(page));
  await expectHydrated(addButton(page));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function add(page: Page, text: string) {
  await addBox(page).fill(text);
  await addButton(page).click();
}

test.describe("a Role's learnings", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test("starts empty, and an added learning is written by a person", async ({
    emptyRole: target,
    page,
  }) => {
    await page.goto(`${listRoute}/${target.roleId}/review`);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );
    await expectHydrated(learningsLink(page));
    await learningsLink(page).click();
    await waitForLandmark(region(page));
    await expectHydrated(addButton(page));

    await expect(page).toHaveURL(
      new RegExp(`${target.roleId}/learnings$`, "u"),
    );
    await expect(learningsLink(page)).toHaveAttribute("aria-current", "page");
    await expect(
      region(page).getByText(learnings.empty.title, { exact: true }),
    ).toBeVisible();
    await expect(lines(page)).toHaveCount(0);
    await expect(
      region(page).getByText("0 of 15 learnings", { exact: true }),
    ).toBeVisible();

    await add(page, "Prefers founders who have run a payments team");
    await expect(says(page, learnings.saved)).toBeVisible();
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first()).toContainText(
      "Prefers founders who have run a payments team",
    );
    await expect(
      lines(page).first().getByText(learnings.origin.human, { exact: true }),
    ).toBeVisible();
    await expect(addBox(page)).toHaveValue("");
    await expect(
      region(page).getByText("1 of 15 learnings", { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingLearningsEvidence(
      target.roleId,
    );
    expect(evidence.versions).toEqual([{ number: 1, source: "human_edit" }]);
    expect(evidence.lockVersion).toBe(1);
    expect(evidence.lines).toEqual([
      {
        citations: 0,
        editedFrom: false,
        hasAuthor: true,
        ordinal: 0,
        origin: "human",
        text: "Prefers founders who have run a payments team",
      },
    ]);
    expect(evidence.auditCounts).toEqual([
      { added: 1, deleted: 0, edited: 0, lineCount: 1 },
    ]);
  });

  test("shows the agent's lines with the decisions behind them, and editing one makes it a person's", async ({
    agentRole: target,
    page,
  }) => {
    await openLearnings(page, target);

    await expect(lines(page)).toHaveCount(3);
    for (const [index, text] of agentLearningTexts.entries()) {
      await expect(lines(page).nth(index)).toContainText(text);
      await expect(
        lines(page)
          .nth(index)
          .getByText(learnings.origin.agent, { exact: true }),
      ).toBeVisible();
    }

    // The decisions behind the first line: a rejection with the Member's note.
    const first = lines(page).first();
    const toggle = first.getByRole("button", {
      exact: true,
      name: "Based on 1 decision",
    });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const decision = first
      .getByRole("list", { exact: true, name: learnings.decisions.listLabel })
      .getByRole("listitem");
    await expect(decision).toHaveCount(1);
    await expect(decision).toContainText(learnings.decisions.rejected);
    await expect(decision).toContainText("Reasons: Location");
    await expect(decision).toContainText("The judge said: Maybe");
    await expect(decision).toContainText("Your note: Wrong city entirely");
    await expect(decision).not.toContainText(learnings.decisions.superseded);

    // The second line cites a rejection the Member later changed their mind about.
    const second = lines(page).nth(1);
    await second
      .getByRole("button", { exact: true, name: "Based on 1 decision" })
      .click();
    await expect(
      second.getByText(learnings.decisions.superseded, { exact: true }),
    ).toBeVisible();

    await editButton(page, 2).click();
    const box = region(page).getByRole("textbox", {
      exact: true,
      name: forLine(learnings.edit.textLabel, 2),
    });
    await expect(box).toHaveValue(agentLearningTexts[1]);
    await box.fill("Avoids job changes within two years");
    await region(page)
      .getByRole("button", {
        exact: true,
        name: forLine(learnings.edit.saveLabel, 2),
      })
      .click();

    await expect(says(page, learnings.saved)).toBeVisible();
    await expect(lines(page)).toHaveCount(3);
    await expect(lines(page).nth(1)).toContainText(
      "Avoids job changes within two years",
    );
    await expect(
      lines(page).nth(1).getByText(learnings.origin.edited, { exact: true }),
    ).toBeVisible();
    await expect(
      lines(page).nth(0).getByText(learnings.origin.agent, { exact: true }),
    ).toBeVisible();
    await expect(editButton(page, 2)).toBeFocused();

    const evidence = await readAutonomousSourcingLearningsEvidence(
      target.roleId,
    );
    expect(evidence.versions).toEqual([
      { number: 1, source: "agent" },
      { number: 2, source: "human_edit" },
    ]);
    expect(evidence.lines.map((line) => [line.origin, line.hasAuthor])).toEqual(
      [
        ["agent", false],
        ["human", true],
        ["agent", false],
      ],
    );
    expect(evidence.lines[1]).toMatchObject({ citations: 1, editedFrom: true });
    expect(evidence.dismissals).toEqual([]);
    expect(evidence.auditCounts).toEqual([
      { added: 0, deleted: 0, edited: 1, lineCount: 3 },
    ]);
  });

  test("deletes a learning after asking, by keyboard, and numbers the rest again", async ({
    agentRole: target,
    page,
  }) => {
    await openLearnings(page, target);
    await expect(lines(page)).toHaveCount(3);

    await deleteButton(page, 2).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: forLine(learnings.delete.title, 2) }),
    ).toBeVisible();
    await expect(dialog).toContainText(agentLearningTexts[1]);

    // Cancelling changes nothing.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(lines(page)).toHaveCount(3);
    expect(
      (await readAutonomousSourcingLearningsEvidence(target.roleId)).versions,
    ).toEqual([{ number: 1, source: "agent" }]);

    await deleteButton(page, 2).focus();
    await page.keyboard.press("Enter");
    await page
      .getByRole("dialog")
      .getByRole("button", { exact: true, name: learnings.delete.confirm })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await expect(says(page, learnings.saved)).toBeVisible();
    await expect(lines(page)).toHaveCount(2);
    await expect(lines(page).nth(0)).toContainText(agentLearningTexts[0]);
    await expect(lines(page).nth(1)).toContainText(agentLearningTexts[2]);
    await expect(deleteButton(page, 3)).toHaveCount(0);
    await expect(deleteButton(page, 2)).toBeVisible();
    await expect(
      region(page).getByRole("heading", { level: 2, name: learnings.title }),
    ).toBeFocused();

    const evidence = await readAutonomousSourcingLearningsEvidence(
      target.roleId,
    );
    expect(evidence.lines.map((line) => [line.ordinal, line.text])).toEqual([
      [0, agentLearningTexts[0]],
      [1, agentLearningTexts[2]],
    ]);
    expect(evidence.dismissals).toEqual([agentLearningTexts[1]]);
    expect(evidence.auditCounts).toEqual([
      { added: 0, deleted: 1, edited: 0, lineCount: 2 },
    ]);
  });

  test("refuses a line about a protected attribute, names it and stores nothing", async ({
    emptyRole: target,
    page,
  }) => {
    await openLearnings(page, target);

    await add(page, "Prefers candidates without children");
    await expect(
      says(
        page,
        "Line 1 mentions marital or family status, which is a protected attribute. Describe the experience or skill instead.",
      ),
    ).toBeVisible();
    await expect(addBox(page)).toHaveValue(
      "Prefers candidates without children",
    );
    await expect(addBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(lines(page)).toHaveCount(0);

    const evidence = await readAutonomousSourcingLearningsEvidence(
      target.roleId,
    );
    expect(evidence.versions).toEqual([]);
    expect(evidence.lockVersion).toBeNull();
    expect(evidence.auditCounts).toEqual([]);
  });

  test("saves a line about a language and a place, which are not protected", async ({
    emptyRole: target,
    page,
  }) => {
    await openLearnings(page, target);

    await add(page, "Must speak fluent German and be based in Berlin");
    await expect(says(page, learnings.saved)).toBeVisible();
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first()).toContainText(
      "Must speak fluent German and be based in Berlin",
    );
    const evidence = await readAutonomousSourcingLearningsEvidence(
      target.roleId,
    );
    expect(evidence.lines.map((line) => line.text)).toEqual([
      "Must speak fluent German and be based in Berlin",
    ]);
  });

  test("stops at the limit: Add is disabled and the counter says why", async ({
    fullRole,
    page,
  }) => {
    await openLearnings(page, fullRole);

    await expect(lines(page)).toHaveCount(15);
    await expect(
      region(page).getByText("15 of 15 learnings", { exact: true }),
    ).toBeVisible();
    await expect(addButton(page)).toBeDisabled();
    await expect(
      region(page).getByText(
        "A Role can have at most 15 learnings. Delete one before adding another.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("says the list changed when another save landed first, and keeps the draft", async ({
    agentRole: target,
    page,
    syntheticSession,
  }) => {
    await openLearnings(page, target);
    await expect(lines(page)).toHaveCount(3);

    await writeCompetingLearningsVersion(
      target.roleId,
      syntheticSession.ids.memberId,
      "Likes people who document decisions",
    );

    await add(page, "Has run a payments team");
    await expect(says(page, learnings.errors.stale)).toBeVisible();
    await expect(addBox(page)).toHaveValue("Has run a payments team");
    // The page refreshed to the list that won.
    await expect(lines(page)).toHaveCount(4);
    await expect(lines(page).nth(3)).toContainText(
      "Likes people who document decisions",
    );
    expect(
      (await readAutonomousSourcingLearningsEvidence(target.roleId)).versions,
    ).toEqual([
      { number: 1, source: "agent" },
      { number: 2, source: "human_edit" },
    ]);

    // Making the change again on the refreshed list saves it.
    await addButton(page).click();
    await expect(says(page, learnings.saved)).toBeVisible();
    await expect(lines(page)).toHaveCount(5);
    await expect(lines(page).nth(4)).toContainText("Has run a payments team");
    expect(
      (await readAutonomousSourcingLearningsEvidence(target.roleId)).versions,
    ).toEqual([
      { number: 1, source: "agent" },
      { number: 2, source: "human_edit" },
      { number: 3, source: "human_edit" },
    ]);
  });

  for (const width of [320, 390] as const) {
    test(`works at ${width}px with the decisions, the form and the dialog, and has no accessibility violations`, async ({
      agentRole,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 700 });
      await openLearnings(page, agentRole);
      await expect(lines(page)).toHaveCount(3);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-learnings-closed-${width}`,
        page,
        testInfo,
      });

      // The decisions behind a line, open.
      await lines(page)
        .nth(2)
        .getByRole("button", { exact: true, name: "Based on 2 decisions" })
        .click();
      await expect(
        lines(page)
          .nth(2)
          .getByRole("list", {
            exact: true,
            name: learnings.decisions.listLabel,
          })
          .getByRole("listitem"),
      ).toHaveCount(2);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-learnings-decisions-${width}`,
        page,
        testInfo,
      });

      // A line being changed, refused for a protected attribute.
      await editButton(page, 1).click();
      const box = region(page).getByRole("textbox", {
        exact: true,
        name: forLine(learnings.edit.textLabel, 1),
      });
      await box.fill("Should be religious");
      await region(page)
        .getByRole("button", {
          exact: true,
          name: forLine(learnings.edit.saveLabel, 1),
        })
        .click();
      await expect(
        says(page, "Line 1 mentions religion, which is a protected attribute."),
      ).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-learnings-refused-${width}`,
        page,
        testInfo,
      });
      await region(page)
        .getByRole("button", { exact: true, name: "Cancel" })
        .click();

      // The delete dialog, open.
      await deleteButton(page, 3).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-learnings-dialog-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width, with the limit reached and an empty Role", async ({
    emptyRole,
    fullRole,
    page,
  }, testInfo) => {
    await openLearnings(page, fullRole);
    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-learnings-full-desktop",
      page,
      testInfo,
    });
    await openLearnings(page, emptyRole);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-learnings-empty-desktop",
      page,
      testInfo,
    });
  });
});
