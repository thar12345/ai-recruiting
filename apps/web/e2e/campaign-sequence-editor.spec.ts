import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  appendConcurrentSequenceVersion,
  createOutreachFixture,
  readCurrentSequenceSteps,
} from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

const sequence = englishMessages.Product.Outreach.sequence;

/**
 * `screens.md` SC4 and SC7-SC12. The editor itself, against real rows: what a
 * CPL writes is stored, comes back on reload, and is refused by name when the
 * policy will not have it.
 *
 * It is a file of its own rather than a second describe in
 * `campaign-sequence.spec.ts`, which covers the read-only card. The two arrived
 * on branches that forked before either landed, and one spec file edited from
 * two directions conflicts at its imports every time; separate files also make
 * it obvious which slice owns which case.
 *
 * Every one of these needs an approved Role Brain, because
 * `private.save_campaign_sequence` refuses a Role without one at the door.
 */
test.describe("writing a Role's campaign sequence", () => {
  const editor = sequence.editor;

  /**
   * The editor's own landmark. Everything is asserted inside it rather than
   * page-wide: Playwright's text engine reads through `display: none` and a
   * strict-mode violation is thrown rather than retried, so a page-wide match
   * against a route that is still settling fails on its first attempt.
   */
  function sequenceEditor(page: Page): Locator {
    return page.getByRole("form", { name: editor.formLabel, exact: true });
  }

  /**
   * Wait for the landmark to be in the live document before anything is read
   * through it. Scoping alone is not enough: Playwright's role engine excludes
   * hidden subtrees while its text engine does not, so waiting on the role
   * makes a copy still staged in React's streaming container unable to satisfy
   * the wait, and `toHaveCount` is retried where a strict-mode violation is
   * thrown on the first attempt instead.
   */
  async function waitForEditor(page: Page): Promise<void> {
    await expect(sequenceEditor(page)).toHaveCount(1);
  }

  async function openEditor(page: Page, roleId: string): Promise<void> {
    const response = await page.goto(`/roles/${roleId}/outreach`);
    expect(response?.status()).toBe(200);
    // A campaign nobody has written opens on the drafting choice rather than
    // on the editor, so a specification that writes by hand takes the manual
    // path first. A campaign that already has copy renders the editor
    // directly, and the button is not there to press.
    await chooseManualPath(page);
    // The count settles the route before anything is read off it, and keeps a
    // page that really did render two editors failing rather than picking one.
    await waitForEditor(page);
    await expect(
      sequenceEditor(page).getByRole("button", { name: editor.save }),
    ).toBeVisible();
  }

  function stepCard(page: Page, position: number): Locator {
    return sequenceEditor(page).getByRole("region", {
      exact: true,
      name: `Step ${String(position)}`,
    });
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

  // PRD V1-OUT-8/32. The whole point of the slice: it is stored, and it is
  // still there after a reload.
  test("writes two steps, stores them, and reads them back", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    await stepCard(page, 1)
      .getByLabel(editor.subjectLabel)
      .fill("quick one, {first_name}");
    await writeStep(
      page,
      1,
      "Hi {first_name}, Warp is hiring one senior SDR.",
      "0",
    );
    await writeStep(page, 2, "Floating this back up, {first_name}.", "3");
    await removeStep(page, 3);

    const unsaved = sequenceEditor(page).getByText(editor.unsaved, {
      exact: true,
    });
    await expect(unsaved).toHaveCount(1);
    await expect(unsaved).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-editor-axe-results",
      page,
      testInfo,
    });

    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    // Version 2, not 1: setting a Role's sending up already opened its campaign
    // with an empty version, which is what the card's "no sequence yet" line
    // reads. The first copy anyone writes is the version after it.
    const saved = sequenceEditor(page).getByRole("status");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("Saved as version 2.");

    const stored = await readCurrentSequenceSteps(fixture.roleId);
    expect(stored).toEqual([
      {
        body: "<p>Hi {first_name}, Warp is hiring one senior SDR.</p>",
        dayOffset: 0,
        position: 1,
        subject: "quick one, {first_name}",
      },
      {
        body: "<p>Floating this back up, {first_name}.</p>",
        dayOffset: 3,
        position: 2,
        subject: null,
      },
    ]);

    await page.reload();
    // A reload is a fresh route, so the landmark is waited for again before
    // anything is read through it -- the same reason `openEditor` does.
    await waitForEditor(page);
    await expect(stepCard(page, 1).getByLabel(editor.subjectLabel)).toHaveValue(
      "quick one, {first_name}",
    );
    await expect(
      stepCard(page, 2).getByRole("textbox", { name: editor.bodyLabel }),
    ).toContainText("Floating this back up, {first_name}.");
  });

  // SC8. A new sequence starts with three steps, and three is the ceiling.
  test("starts with three steps and stores all three", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("quick one");
    await writeStep(page, 1, "First email.", "0");
    await writeStep(page, 2, "Second email.", "3");
    await writeStep(page, 3, "Last email.", "7");
    await expect(
      sequenceEditor(page).getByRole("button", { name: editor.addStep }),
    ).toBeDisabled();

    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    const saved = sequenceEditor(page).getByRole("status");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("Saved as version 2.");

    const stored = await readCurrentSequenceSteps(fixture.roleId);
    expect(stored.map((step) => step.dayOffset)).toEqual([0, 3, 7]);
    expect(stored.map((step) => step.subject)).toEqual([
      "quick one",
      null,
      null,
    ]);
  });

  // `screens.md` C. Each of the five, provoked against a real command rather
  // than a stubbed one, and each landing on the field it is about.
  test("refuses an unregistered variable by name", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);
    await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("quick one");
    await writeStep(page, 1, "Hi {first_name}, one quick question.", "0");
    await writeStep(page, 2, "How is hiring at {company} going?", "3");
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();

    await expect(stepCard(page, 2)).toContainText(
      "Step 2 uses a variable that doesn't exist: {company}. Available: {first_name}, {sender_first_name}, {sender_title}, {role_title}, {company_name}.",
    );
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual([]);
  });

  test("refuses a link that is not https, naming the link", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);
    await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("quick one");
    await writeStep(page, 1, "See the product.", "0");
    await writeStep(page, 2, "Following up.", "3");

    // The toolbar's own insert, so the refusal is about a link a CPL made.
    await stepCard(page, 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .click();
    await stepCard(page, 1)
      .getByRole("button", { name: editor.toolbar.link })
      .click();
    const dialog = page.getByRole("dialog", { name: editor.link.title });
    await dialog
      .getByLabel(editor.link.urlLabel)
      .fill("http://warp.com/product");
    await dialog.getByRole("button", { name: editor.link.confirm }).click();
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();

    await expect(stepCard(page, 1)).toContainText(
      "Step 1 has a link that isn't https. http://warp.com/product — links must be https:// or mailto:.",
    );
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual([]);
  });

  test("saves and reloads a first email with no subject", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);
    await writeStep(page, 1, "First email.", "0");
    await writeStep(page, 2, "Second email.", "3");
    await removeStep(page, 3);
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    await expect(sequenceEditor(page).getByRole("status")).toContainText(
      editor.feedback.saved.replace("{version, number}", "2"),
    );
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual([
      { body: "<p>First email.</p>", dayOffset: 0, position: 1, subject: "" },
      {
        body: "<p>Second email.</p>",
        dayOffset: 3,
        position: 2,
        subject: null,
      },
    ]);
    await page.reload();
    await waitForEditor(page);
    await expect(stepCard(page, 1).getByLabel(editor.subjectLabel)).toHaveValue(
      "",
    );
    await expect(stepCard(page, 2)).toContainText(editor.inheritedNoSubject);
    await testInfo.attach("blank-subject-desktop", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(
      stepCard(page, 1).getByLabel(editor.subjectLabel),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320),
    ).toBe(true);
    await expectNoAccessibilityViolations({
      attachmentName: "blank-subject-axe",
      page,
      testInfo,
    });
    await testInfo.attach("blank-subject-320", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  test("refuses two steps on the same day, naming both", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true, memberStatuses: [] },
    );
    const before = await readCurrentSequenceSteps(fixture.roleId);
    expect(before.map((step) => step.dayOffset)).toEqual([0, 3, 7]);
    await openEditor(page, fixture.roleId);
    // Start with valid stored copy and introduce only the duplicate day.
    await stepCard(page, 3).getByLabel(editor.dayLabel).fill("3");
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();

    await expect(stepCard(page, 3)).toContainText(
      "Step 3 is on day 3, the same as step 2. Each step goes out at least a day after the one before it, and no later than day 14.",
    );
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(before);
  });

  // SC12. The editor's lock version is stale, so the save is refused and the
  // version already stored is left exactly as it was.
  test("refuses a save that would overwrite someone else's, and overwrites nothing", async ({
    member,
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    await appendConcurrentSequenceVersion(
      fixture.roleId,
      syntheticSession.ids.memberId,
    );
    const before = await readCurrentSequenceSteps(fixture.roleId);

    await stepCard(page, 1)
      .getByLabel(editor.subjectLabel)
      .fill("mine, not theirs");
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();

    // Scoped to the editor: Next.js keeps its own empty route announcer with
    // `role="alert"` on every page, and a page-wide text match would also read
    // through anything the route left hidden behind it.
    const conflict = sequenceEditor(page).getByRole("alert");
    await expect(conflict).toHaveCount(1);
    await expect(conflict).toContainText(
      `${member.displayName} saved a change while this was open. Nothing was overwritten. Reload to see their version, then reapply your edits.`,
    );
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(before);
  });

  // SC9. The two addresses a CPL would otherwise leave the editor to look up.
  // The assertion that matters is the last one: the inserted links survive the
  // real save command, so neither insert can produce copy the sanitiser
  // refuses.
  test("inserts the job description address and the Company website, and stores both", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      {
        approveRoleBrain: true,
        companyPrimaryDomain: "warp.dev",
        jobDescriptionUrl: "https://warp.dev/careers/senior-sdr",
      },
    );
    await openEditor(page, fixture.roleId);

    await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("quick one");
    await writeStep(page, 1, "The role, in full:", "0");
    await writeStep(page, 2, "And the company:", "3");
    await removeStep(page, 3);

    // The caret is left in the body the insert is meant for, which is how a
    // CPL reaches the toolbar: type, then press the button.
    await stepCard(page, 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .click();
    // Where a click lands inside a document depends on how the line wrapped,
    // and the insert goes in at the caret. `End` puts it somewhere this
    // specification can assert about.
    await page.keyboard.press("End");
    await stepCard(page, 1)
      .getByRole("button", { name: editor.toolbar.jobDescription })
      .click();
    await stepCard(page, 2)
      .getByRole("textbox", { name: editor.bodyLabel })
      .click();
    await page.keyboard.press("End");
    await stepCard(page, 2)
      .getByRole("button", { name: editor.toolbar.companyWebsite })
      .click();

    await expect(
      stepCard(page, 1).getByRole("link", {
        name: "https://warp.dev/careers/senior-sdr",
      }),
    ).toBeVisible();
    await expect(
      stepCard(page, 2).getByRole("link", { name: "https://warp.dev" }),
    ).toBeVisible();

    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    const saved = sequenceEditor(page).getByRole("status");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("Saved as version 2.");

    const stored = await readCurrentSequenceSteps(fixture.roleId);
    expect(stored.map((step) => step.body)).toEqual([
      '<p>The role, in full:<a href="https://warp.dev/careers/senior-sdr">https://warp.dev/careers/senior-sdr</a></p>',
      '<p>And the company:<a href="https://warp.dev">https://warp.dev</a></p>',
    ]);
  });

  // SC9's absent case. A pasted job description leaves no address, and this
  // fixture's Company carries no domain, so neither control is rendered --
  // rather than one that inserts nothing.
  test("offers neither insert when the Role and the Company carry no address", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    await expect(
      stepCard(page, 1).getByRole("button", { name: editor.toolbar.link }),
    ).toBeVisible();
    await expect(
      stepCard(page, 1).getByRole("button", {
        name: editor.toolbar.jobDescription,
      }),
    ).toHaveCount(0);
    await expect(
      stepCard(page, 1).getByRole("button", {
        name: editor.toolbar.companyWebsite,
      }),
    ).toHaveCount(0);
  });

  // SC9, and the reason both addresses are read by the sequence loader rather
  // than beside the sending cards. This Role has no sending domain at all, so
  // the sending half has nothing to show: the toolbar still carries both
  // inserts, which it could not do if either came from the sending read.
  test("offers both inserts on a Role whose sending half is not set up", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      {
        approveRoleBrain: true,
        companyPrimaryDomain: "warp.dev",
        jobDescriptionUrl: "https://warp.dev/careers/senior-sdr",
      },
    );
    await openEditor(page, fixture.roleId);

    await expect(
      page.getByText(
        englishMessages.Product.Outreach.sending.noDomainDescription.replace(
          "{company}",
          fixture.companyName,
        ),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      stepCard(page, 1).getByRole("button", {
        name: editor.toolbar.jobDescription,
      }),
    ).toBeVisible();
    await expect(
      stepCard(page, 1).getByRole("button", {
        name: editor.toolbar.companyWebsite,
      }),
    ).toBeVisible();
  });

  test("renders the editor legibly at a narrow viewport", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await page.setViewportSize({ height: 800, width: 320 });
    await openEditor(page, fixture.roleId);

    await expect(stepCard(page, 1)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });
});
