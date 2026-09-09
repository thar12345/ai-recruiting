import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { outreachTab, waitForLandmark } from "./landmarks";
import {
  createOutreachFixture,
  markSequenceClientReviewed,
  readCurrentSequenceSteps,
  readSequenceVersions,
} from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

const sequence = englishMessages.Product.Outreach.sequence;

/**
 * `screens.md` SC20-SC22 and PRD V1-OUT-36. The version history, against real
 * rows: every version the campaign has had is listed and readable, and
 * restoring one appends rather than rewinds.
 *
 * This is what makes redrafting safe, so what these cases settle is the shape
 * of the rows a restore leaves behind -- the source version still standing
 * where it was, a new version above it carrying the same copy and naming what
 * it came from, and the client-review tick cleared because a new version is a
 * version nobody has signed off.
 */
test.describe("a Role's campaign sequence history", () => {
  const editor = sequence.editor;
  const history = sequence.history;

  /**
   * Everything is asserted inside a landmark rather than page-wide:
   * Playwright's text engine reads through `display: none` while its role
   * engine does not, and a strict-mode violation is thrown rather than polled.
   */
  function sequenceEditor(page: Page): Locator {
    return page.getByRole("form", { name: editor.formLabel, exact: true });
  }

  function historySheet(page: Page): Locator {
    return page.getByRole("dialog", { name: history.title, exact: true });
  }

  function stepCard(page: Page, position: number): Locator {
    return sequenceEditor(page).getByRole("region", {
      exact: true,
      name: `Step ${String(position)}`,
    });
  }

  async function openEditor(page: Page, roleId: string): Promise<void> {
    const response = await page.goto(`/roles/${roleId}/outreach`);
    expect(response?.status()).toBe(200);
    // A campaign nobody has written opens on the drafting choice rather than
    // on the editor, so a specification that writes by hand takes the manual
    // path first. A campaign that already has copy renders the editor
    // directly, and the button is not there to press.
    await chooseManualPath(page);
    await expect(sequenceEditor(page)).toHaveCount(1);
    await expect(
      sequenceEditor(page).getByRole("button", { name: editor.save }),
    ).toBeVisible();
  }

  async function writeStep(
    page: Page,
    position: number,
    body: string,
    day: string,
  ): Promise<void> {
    const card = stepCard(page, position);
    await card.getByLabel(editor.dayLabel).fill(day);
    await card.getByRole("textbox", { name: editor.bodyLabel }).fill(body);
  }

  async function removeStep(page: Page, position: number): Promise<void> {
    await stepCard(page, position)
      .getByRole("button", { name: editor.removeStep })
      .click();
  }

  async function save(page: Page, expectedVersion: number): Promise<void> {
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    const saved = sequenceEditor(page).getByRole("status");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText(
      `Saved as version ${String(expectedVersion)}.`,
    );
  }

  /**
   * Two saves on top of the empty version setting up sending already opened,
   * so the Role reaches the history with a v2 and a v3 to tell apart.
   *
   * Version 1 holds no copy, which is what the card's "no sequence yet" line
   * reads; the first copy anyone writes is the version after it.
   */
  async function writeTwoVersions(page: Page, roleId: string): Promise<void> {
    await openEditor(page, roleId);
    await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("the first");
    await writeStep(page, 1, "The copy a CPL wants back.", "0");
    await writeStep(page, 2, "The follow-up a CPL wants back.", "3");
    await removeStep(page, 3);
    await save(page, 2);

    // Reloaded between saves rather than saved twice against one render: the
    // second save's expected version pointer and lock version come from the
    // server render, and reading them off a page that has just written is what
    // a CPL does anyway.
    await openEditor(page, roleId);
    await writeStep(page, 1, "A redraft nobody liked.", "0");
    await save(page, 3);
  }

  /**
   * A reviewed or live sequence collapses so the tab leads with its line, so a
   * case that reaches the history through one has to open the card first.
   */
  async function expandCard(page: Page): Promise<void> {
    await page.getByRole("button", { name: sequence.toggle }).click();
  }

  async function openHistory(page: Page): Promise<void> {
    await page.getByRole("button", { name: history.open }).click();
    await expect(historySheet(page)).toHaveCount(1);
    await expect(
      historySheet(page).getByRole("heading", { name: history.title }),
    ).toBeVisible();
  }

  // SC20. Number, author, time, origin, and which version was reviewed.
  test("lists every version the campaign has had", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await writeTwoVersions(page, fixture.roleId);
    await markSequenceClientReviewed(
      fixture.roleId,
      syntheticSession.ids.memberId,
    );
    await page.reload();
    await expandCard(page);
    await openHistory(page);

    const rows = historySheet(page).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("v3");
    await expect(rows.nth(0)).toContainText("edited this");
    await expect(rows.nth(0)).toContainText(history.row.current);
    await expect(rows.nth(0)).toContainText(history.row.clientReviewed);
    await expect(rows.nth(1)).toContainText("v2");
    // Version 1 carries no copy, so it says so rather than offering a restore
    // that could only write nothing.
    await expect(rows.nth(2)).toContainText("v1");
    await expect(
      historySheet(page).getByRole("button", { name: "Restore v1" }),
    ).toHaveCount(0);
    await expect(
      historySheet(page).getByRole("button", { name: "Restore v3" }),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-history-axe-results",
      page,
      testInfo,
    });
  });

  // SC21. A version is readable from the list, exactly as it was written.
  test("reads an earlier version without leaving the sheet", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await writeTwoVersions(page, fixture.roleId);
    await openHistory(page);

    await historySheet(page).getByRole("button", { name: "View v2" }).click();
    const reading = historySheet(page).getByRole("group", {
      exact: true,
      name: "Version 2, read-only",
    });
    await expect(reading).toHaveCount(1);
    await expect(reading).toContainText("Step 1 · day 0");
    await expect(reading).toContainText("Subject: the first");
    await expect(reading).toContainText("The copy a CPL wants back.");
    await expect(reading).toContainText("The follow-up a CPL wants back.");
  });

  /**
   * The slice's reason to exist. A CPL who dislikes a redraft restores what
   * they had, and what they get is a new version carrying that copy -- not the
   * old version brought back to life.
   */
  test("restores an earlier version by appending it, and clears the review", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await writeTwoVersions(page, fixture.roleId);
    await markSequenceClientReviewed(
      fixture.roleId,
      syntheticSession.ids.memberId,
    );
    await page.reload();
    // `page.reload` resolves on `load`, so the tab is waited for again before
    // its summary is read. See `landmarks.ts`.
    const reviewedTab = await waitForLandmark(outreachTab(page));
    await expect(
      reviewedTab.getByText("2 steps · reviewed by ", { exact: false }),
    ).toBeVisible();
    await expandCard(page);
    await openHistory(page);

    await historySheet(page)
      .getByRole("button", { name: "Restore v2" })
      .click();

    // SC22. The confirmation says plainly that restoring appends and that the
    // review tick goes with it, before anything is written.
    const confirmation = page.getByRole("dialog", {
      exact: true,
      name: "Restore version 2?",
    });
    await expect(confirmation).toHaveCount(1);
    await expect(confirmation).toContainText("Restoring does not rewind.");
    await expect(confirmation).toContainText(history.restore.clearsReview);
    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-restore-axe-results",
      page,
      testInfo,
    });

    await confirmation
      .getByRole("button", { name: history.restore.confirm })
      .click();
    await expect(historySheet(page).getByRole("status")).toContainText(
      "Restored as version 4.",
    );

    // A new v4, not a v2 that came back to life: the earlier versions are
    // immutable and still exactly where they were.
    expect(await readSequenceVersions(fixture.roleId)).toEqual([
      {
        origin: "restored",
        restoredFromVersionId: expect.any(String),
        versionNumber: 4,
      },
      { origin: "cpl_edited", restoredFromVersionId: null, versionNumber: 3 },
      { origin: "cpl_edited", restoredFromVersionId: null, versionNumber: 2 },
      { origin: "cpl_edited", restoredFromVersionId: null, versionNumber: 1 },
    ]);

    // Its content equals the source exactly, because the stored copy is
    // canonical and re-sanitising a canonical body is a fixed point.
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual([
      {
        body: "<p>The copy a CPL wants back.</p>",
        dayOffset: 0,
        position: 1,
        subject: "the first",
      },
      {
        body: "<p>The follow-up a CPL wants back.</p>",
        dayOffset: 3,
        position: 2,
        subject: null,
      },
    ]);

    // The reviewed pointer no longer equals the current one, so the tick is
    // cleared and the launch gate shuts.
    // The successful restore refreshes the current route itself. The editor,
    // preview, review state, and launch gate must therefore reflect the newly
    // appended version without a manual browser reload.
    const clearedTab = await waitForLandmark(outreachTab(page));
    await expect(
      // Two day offsets, so the locale's list format joins them with "and"
      // and no comma; the three-step line in the sibling spec reads
      // "day 0, 3, and 7".
      clearedTab.getByText("2 steps · day 0 and 3 · not client-reviewed"),
    ).toBeVisible();
    await expect(
      clearedTab.getByText(sequence.statuses.needsReview),
    ).toBeVisible();
  });

  test("renders the history legibly at a narrow viewport", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await writeTwoVersions(page, fixture.roleId);
    await page.setViewportSize({ height: 800, width: 320 });
    await openHistory(page);

    await expect(
      historySheet(page).getByRole("button", { name: "Restore v2" }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(overflow).toBeLessThanOrEqual(320);
  });
});
