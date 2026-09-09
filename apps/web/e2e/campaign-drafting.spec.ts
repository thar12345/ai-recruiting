import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { outreachTab, waitForLandmark } from "./landmarks";
import {
  createOutreachFixture,
  readLatestCampaignCopyDraft,
  seedCampaignCopyDraft,
} from "./outreach-fixture";

const sequence = englishMessages.Product.Outreach.sequence;

/**
 * The card's own alerts.
 *
 * Next renders a permanent, permanently empty route announcer with
 * `role="alert"`, so an unqualified role lookup is a strict-mode violation
 * rather than a miss. Alerts that say something are the card's; the count that
 * follows still fails if the card renders two.
 */
function statedAlert(page: Page): Locator {
  return page.getByRole("alert").filter({ hasText: /\S/u });
}

/**
 * `screens.md` SC2, SC3 and SC24 in the browser.
 *
 * The six failure states are the reason this file exists. They are enumerated
 * in nine places that have to move together, and the web half of that set is a
 * lookup a compiler checks and a set of `en.json` keys it cannot: a code mapped
 * to the wrong message still renders a message. These cases seed each stored
 * error code and read what the card actually says.
 *
 * Every locator is scoped to a landmark and every case waits on that landmark
 * before asserting, because `page.goto` resolves while markup can still sit in
 * React's hidden streaming container: Playwright's text engine reads through a
 * hidden subtree while its role engine does not, and a strict-mode violation is
 * thrown rather than polled, so it is never retried.
 */

/** The stored code, and the sentence the card owes the CPL for it. */
const failures = [
  {
    code: "configuration_unavailable",
    message: sequence.drafting.errors.configuration,
    reason: sequence.drafting.reasons.configuration,
  },
  {
    code: "provider_credits_exhausted",
    message: sequence.drafting.errors.credits,
    reason: sequence.drafting.reasons.credits,
  },
  {
    code: "workflow_retries_exhausted",
    message: sequence.drafting.errors.exhausted,
    reason: sequence.drafting.reasons.exhausted,
  },
  {
    code: "campaign_copy_output_invalid",
    message: sequence.drafting.errors.invalidOutput,
    reason: sequence.drafting.reasons.invalidOutput,
  },
  {
    code: "provider_refused",
    message: sequence.drafting.errors.refused,
    reason: sequence.drafting.reasons.refused,
  },
  {
    code: "provider_timeout",
    message: sequence.drafting.errors.timeout,
    reason: sequence.drafting.reasons.timeout,
  },
] as const;

test.describe("drafting a Role's sequence", () => {
  for (const failure of failures) {
    test(`names ${failure.code} on its own and keeps writing it open`, async ({
      page,
      syntheticSession,
    }) => {
      const fixture = await createOutreachFixture(
        "warming",
        syntheticSession.ids.memberId,
        { approveRoleBrain: true },
      );
      await seedCampaignCopyDraft(
        fixture.roleId,
        syntheticSession.ids.memberId,
        { errorCode: failure.code, status: "failed" },
      );

      await page.goto(`/roles/${fixture.roleId}/outreach`);

      const tab = await waitForLandmark(outreachTab(page));
      const alert = statedAlert(page);
      await expect(alert).toHaveCount(1);
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(sequence.drafting.failureTitle);
      // The message is the point: a code mapped to the wrong key still renders
      // a sentence, and only its exact text tells the two apart.
      await expect(
        alert.getByText(failure.message, { exact: true }),
      ).toBeVisible();
      await expect(
        alert.getByText(sequence.drafting.manualPath, { exact: true }),
      ).toBeVisible();

      // `screens.md` A: the collapsed line names the reason in the CPL's terms.
      await expect(
        tab.getByText(`Drafting failed — ${failure.reason}`, { exact: true }),
      ).toBeVisible();
      // Exact: the card's description and the alert's title both end in
      // "failed", and only the pill is the status this asserts.
      await expect(
        tab.getByText(sequence.statuses.failed, { exact: true }),
      ).toBeVisible();
    });
  }

  test("gives the six failures six different sentences", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    // A regression that collapses two codes onto one message passes every case
    // above, because each still finds its own text somewhere on the page. Only
    // comparing the set catches it.
    const messages = new Set<string>(failures.map(({ message }) => message));
    const reasons = new Set<string>(failures.map(({ reason }) => reason));
    expect(messages.size).toBe(failures.length);
    expect(reasons.size).toBe(failures.length);
    expect(messages.has(sequence.drafting.errors.unknown)).toBe(false);

    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await seedCampaignCopyDraft(fixture.roleId, syntheticSession.ids.memberId, {
      errorCode: "provider_credits_exhausted",
      status: "failed",
    });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await expect(statedAlert(page)).toHaveCount(1);

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-drafting-failed-axe-results",
      page,
      testInfo,
    });
  });

  // SC3. A Role with no copy retries without a complaint, because there is
  // nothing stored to object to.
  test("offers a retry that carries no complaint when nothing is written", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await seedCampaignCopyDraft(fixture.roleId, syntheticSession.ids.memberId, {
      errorCode: "provider_timeout",
      status: "failed",
    });
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const alert = statedAlert(page);
    await expect(alert).toHaveCount(1);
    await expect(
      alert.getByRole("button", { name: sequence.drafting.retry }),
    ).toBeVisible();
  });

  // SC2. The normal first arrival: the agent is writing, the editor is not
  // offered, and the CPL is free to leave the page.
  test("says which versions a running draft is reading, and offers no editor", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await seedCampaignCopyDraft(fixture.roleId, syntheticSession.ids.memberId, {
      errorCode: null,
      status: "pending",
    });

    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const tab = await waitForLandmark(outreachTab(page));
    const status = tab.getByRole("status").filter({
      hasText: sequence.drafting.inFlightTitle,
    });
    await expect(status).toHaveCount(1);
    await expect(status).toContainText(sequence.drafting.inFlightTitle);
    await expect(
      status.getByText(sequence.drafting.inFlightDescription, { exact: true }),
    ).toBeVisible();
    await expect(tab.getByText(sequence.statuses.working)).toBeVisible();
    await expect(
      tab.getByText("Drafting from Role Brain v1 · Company Brain v1", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("form", { name: sequence.editor.formLabel }),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-drafting-in-flight-axe-results",
      page,
      testInfo,
    });
  });

  // SC1. Nothing written is two actions rather than an empty form.
  test("offers to draft or to write it by hand when nothing is written", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    await expect(
      page.getByRole("button", { name: sequence.drafting.start }),
    ).toBeVisible();
    await expect(
      page.getByRole("form", { name: sequence.editor.formLabel }),
    ).toHaveCount(0);

    await page
      .getByRole("button", { name: sequence.drafting.writeItMyself })
      .click();
    const editor = page.getByRole("form", { name: sequence.editor.formLabel });
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("region", { name: /^Step \d+$/u }),
    ).toHaveCount(3);
    for (const [position, day] of [0, 3, 7].entries()) {
      await expect(
        editor
          .getByRole("region", { name: `Step ${String(position + 1)}` })
          .getByLabel(sequence.editor.dayLabel),
      ).toHaveValue(String(day));
    }
  });

  // PRD E5, CS7. Approving the Brain asked for a draft and the Company's own
  // research is not finished, so the card says what is being waited on. Both
  // actions stay: the page is a snapshot, research that finished a moment ago
  // is invisible to it, and the command names its own refusal.
  test("says drafting is waiting on the Company Brain, and withdraws neither action", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );

    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const tab = await waitForLandmark(outreachTab(page));
    const status = tab.getByRole("status").filter({
      hasText: sequence.awaitingCompanyBrain.title,
    });
    await expect(status).toHaveCount(1);
    await expect(status).toContainText(sequence.awaitingCompanyBrain.title);
    await expect(
      status.getByText(sequence.awaitingCompanyBrain.description, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      tab.getByText(sequence.summary.awaitingCompanyBrain, { exact: true }),
    ).toBeVisible();
    // Exact: the card's description, the alert's title and the Candidates card
    // all say "waiting" too, and only the pill is the status this asserts.
    await expect(
      tab.getByText(sequence.statuses.waiting, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sequence.drafting.start }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sequence.drafting.writeItMyself }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-drafting-awaiting-company-brain-axe-results",
      page,
      testInfo,
    });
  });
});

/**
 * PRD V1-OUT-39, `screens.md` SC24 and SC25. The complaint exists before the
 * agent runs, and the refusal is the database's rather than the browser's, so
 * these cases read the stored rows rather than trusting the screen.
 */
test.describe("asking for a redraft", () => {
  test("refuses a redraft that says nothing, and writes no request", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const tab = await waitForLandmark(outreachTab(page));
    await tab.getByRole("button", { name: sequence.redraft.all }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toContainText(sequence.redraft.titleSequence);

    // Exact, because the dialog's close control is labelled "Close the redraft
    // form" and a substring match would resolve to both.
    await dialog
      .getByRole("button", { exact: true, name: sequence.redraft.submit })
      .click();

    await expect(
      dialog.getByText(sequence.redraft.errors.reasonRequired, {
        exact: true,
      }),
    ).toBeVisible();
    // Nothing ran, so nothing was written: the refusal is not a message over a
    // request that happened anyway.
    expect(await readLatestCampaignCopyDraft(fixture.roleId)).toBeNull();

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-redraft-form-axe-results",
      page,
      testInfo,
    });
  });

  test("stores the chip, the words and what was wanted with the request", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true, researchCompanyBrain: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const tab = await waitForLandmark(outreachTab(page));
    await tab.getByRole("button", { name: sequence.redraft.all }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCount(1);

    await dialog
      .getByRole("checkbox", { name: sequence.redraft.complaints.tooGeneric })
      .click();
    await dialog
      .getByRole("textbox", { name: sequence.redraft.noteLabel })
      .fill("It reads like a template.");
    await dialog
      .getByRole("textbox", { name: sequence.redraft.wantedLabel })
      .fill("Lead with the build system.");
    // Exact, because the dialog's close control is labelled "Close the redraft
    // form" and a substring match would resolve to both.
    await dialog
      .getByRole("button", { exact: true, name: sequence.redraft.submit })
      .click();

    // The form closes on the answer rather than on the click, so its absence is
    // what says the request was accepted.
    await expect(dialog).toHaveCount(0);
    await expect(tab.getByText(sequence.statuses.working)).toBeVisible();

    const stored = await readLatestCampaignCopyDraft(fixture.roleId);
    expect(stored).toEqual({
      complaints: ["too_generic"],
      note: "It reads like a template.",
      scope: "sequence",
      status: "pending",
      stepPosition: null,
      wanted: "Lead with the build system.",
    });
  });

  // SC7. A step carries its own redraft, and the form names the step.
  test("names the step a single-step redraft is about", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true, researchCompanyBrain: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    const editor = page.getByRole("form", { name: sequence.editor.formLabel });
    await expect(editor).toHaveCount(1);
    const secondStep = editor.getByRole("region", { name: "Step 2" });
    await expect(secondStep).toHaveCount(1);
    await secondStep
      .getByRole("button", { name: sequence.redraft.step })
      .click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toContainText("Redraft step 2");

    await dialog
      .getByRole("checkbox", { name: sequence.redraft.complaints.weakSubject })
      .click();
    // Exact, because the dialog's close control is labelled "Close the redraft
    // form" and a substring match would resolve to both.
    await dialog
      .getByRole("button", { exact: true, name: sequence.redraft.submit })
      .click();
    await expect(dialog).toHaveCount(0);

    const stored = await readLatestCampaignCopyDraft(fixture.roleId);
    expect(stored?.scope).toBe("step");
    expect(stored?.stepPosition).toBe(2);
    expect(stored?.complaints).toEqual(["weak_subject"]);
  });

  test("refuses a second request while one is already running", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await seedCampaignCopyDraft(fixture.roleId, syntheticSession.ids.memberId, {
      errorCode: null,
      status: "pending",
    });
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    // A draft in flight leaves no editor and no Redraft all, so the second
    // press is refused by the card offering nothing to press rather than by a
    // message. That is the partial unique index showing through the screen.
    const tab = await waitForLandmark(outreachTab(page));
    await expect(tab.getByText(sequence.statuses.working)).toBeVisible();
    await expect(
      tab.getByRole("button", { name: sequence.redraft.all }),
    ).toHaveCount(0);
  });
});
