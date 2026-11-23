import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  acceptLinkedInReply,
  createTriageLinkedInReviewFixture,
  readLinkedInReviewOutcome,
  type TriageLinkedInReviewFixture,
} from "./triage-linkedin-review-fixture";

/**
 * A LinkedIn message Provena could not confirm as a candidate's reply, in
 * Triage's Unmatched tab on the Triage suite's server. The list names it
 * without its body; only the resolution panel reads the body, and a Member
 * either links it to an offered candidate's original Role conversation or
 * dismisses it, resuming nothing.
 */

const triage = englishMessages.Product.Triage;
const review = triage.linkedinReview;

function message(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)(?:, number)?\}/gu, (whole, key: string) => {
    const value = values[key];
    return value === undefined ? whole : String(value);
  });
}

function listRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: triage.list.region,
  });
}

function reviewRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: review.panel.title,
  });
}

/** After the Member's own decision the pane names the outcome instead. */
function outcomeRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: review.panel.resolvedTitle,
  });
}

/**
 * The action refreshes the route, which reads the review as no longer
 * pending: once the list has dropped it, the outcome must still be drawn and
 * the not-found state never shown.
 */
async function expectOutcomeSurvivesRefresh(
  page: Page,
  status: string,
): Promise<Locator> {
  await expect(
    listRegion(page).getByRole("heading", { name: review.groupTitle }),
  ).toHaveCount(0);
  const outcome = outcomeRegion(page);
  await expect(outcome.getByRole("status")).toHaveText(status);
  await expect(
    workspaceMain(page).getByText(review.panel.notFound),
  ).toHaveCount(0);
  return outcome;
}

async function openUnmatched(
  page: Page,
  fixture: TriageLinkedInReviewFixture,
  reviewId: string | null = null,
): Promise<Locator> {
  const params = new URLSearchParams({
    role: fixture.roleId,
    scope: "all_roles",
    tab: "unmatched",
  });
  if (reviewId !== null) params.set("review", reviewId);
  await page.goto(`/triage?${params.toString()}`);
  const main = await waitForLandmark(workspaceMain(page));
  await expect(
    main.getByRole("heading", { level: 1, name: triage.title }),
  ).toBeVisible();
  return main;
}

async function expectContained(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('[data-slot="sidebar-inset"]')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
}

async function audit(
  page: Page,
  testInfo: TestInfo,
  attachmentName: string,
): Promise<void> {
  await expectContained(page);
  await expectNoAccessibilityViolations({ attachmentName, page, testInfo });
  await testInfo.attach(attachmentName, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

test.describe("Triage LinkedIn review", () => {
  let fixture: TriageLinkedInReviewFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageLinkedInReviewFixture(
      syntheticSession.ids.memberId,
    );
  });

  for (const width of [1440, 320]) {
    test(`lists a held LinkedIn message without its body and dismisses it without resuming outreach at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const main = await openUnmatched(page, fixture);
      await expect(
        main.getByRole("tab", {
          exact: true,
          name: message(triage.tabs.unmatched.linkedInReviewsOnly, {
            reviews: 1,
          }),
        }),
      ).toBeVisible();
      const list = listRegion(page);
      await expect(
        list.getByRole("heading", { level: 2, name: review.groupTitle }),
      ).toBeVisible();
      const row = list.getByRole("link", {
        name: new RegExp(review.row.needsReview, "u"),
      });
      await expect(row).toBeVisible();
      await expect(row).toContainText(fixture.candidateName);
      await expect(main.getByText(fixture.messageBody)).toHaveCount(0);
      await audit(page, testInfo, `linkedin-review-list-${width}`);

      await row.click();
      const panel = await waitForLandmark(reviewRegion(page));
      await expect(
        panel.getByRole("heading", { level: 2, name: review.panel.title }),
      ).toBeFocused();
      await expect(panel.getByText(fixture.messageBody)).toBeVisible();
      await expect(panel).toContainText(
        "Needs review — LinkedIn outreach for this candidate is stopped and does not resume on its own.",
      );
      await expect(panel).toContainText(review.panel.notAReply);
      await expect(panel).toContainText(review.panel.link.description);
      await expect(panel).toContainText(review.panel.dismiss.description);
      await audit(page, testInfo, `linkedin-review-panel-${width}`);

      await panel
        .getByRole("textbox", { name: review.panel.dismiss.noteLabel })
        .fill("Not a candidate reply");
      await panel
        .getByRole("button", { name: review.panel.dismiss.confirm })
        .click();
      const outcome = outcomeRegion(page);
      await expect(outcome.getByRole("status")).toHaveText(
        review.panel.dismissed,
      );
      await expect(outcome.getByRole("status")).toBeFocused();
      await expectOutcomeSurvivesRefresh(page, review.panel.dismissed);
      await expect(
        outcome.getByRole("link", { name: review.panel.openConversation }),
      ).toHaveCount(0);

      const stored = await readLinkedInReviewOutcome(fixture.observationId);
      expect(stored.decision).toBe("dismiss");
      expect(stored.message_id).toBeNull();
      expect(stored.resumed).toBe(0);
      expect(stored.held).toBeGreaterThan(0);

      await page.reload();
      await expect(
        listRegion(page).getByRole("heading", { name: review.groupTitle }),
      ).toHaveCount(0);
    });
  }

  test("links a held message to its candidate's Role conversation, whose Reply says LinkedIn replies are not available yet", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openUnmatched(page, fixture, fixture.observationId);
    const panel = await waitForLandmark(reviewRegion(page));
    // A deep link does not move focus; a pressed row does.
    await expect(
      panel.getByRole("heading", { level: 2, name: review.panel.title }),
    ).not.toBeFocused();
    await panel
      .getByRole("button", { name: review.panel.link.confirm })
      .click();
    await expect(panel.getByRole("alert")).toHaveText(
      review.panel.link.chooseFirst,
    );
    await panel
      .getByRole("radio", {
        name: message(review.panel.link.choice, {
          company: fixture.companyName,
          name: fixture.candidateName,
          role: fixture.roleTitle,
        }),
      })
      .check();
    await panel
      .getByRole("button", { name: review.panel.link.confirm })
      .click();
    const outcome = outcomeRegion(page);
    await expect(outcome.getByRole("status")).toHaveText(review.panel.linked);
    await expect(outcome.getByRole("status")).toBeFocused();
    await expectOutcomeSurvivesRefresh(page, review.panel.linked);
    await audit(page, testInfo, "linkedin-review-linked-1440");

    const stored = await readLinkedInReviewOutcome(fixture.observationId);
    expect(stored.decision).toBe("link");
    expect(stored.message_id).not.toBeNull();
    expect(stored.conversation_id).not.toBeNull();
    expect(stored.resumed).toBe(0);
    await acceptLinkedInReply(stored.message_id ?? "");

    // Whether the conversation opened at link time depends on its intake, so
    // the spec follows it by address once the intake has run.
    await page.goto(`/triage?thread=${stored.conversation_id ?? ""}`);
    const thread = await waitForLandmark(
      workspaceMain(page).getByRole("region", {
        exact: true,
        name: fixture.candidateName,
      }),
    );
    await expect(
      thread.getByText(triage.thread.channelLinkedIn, { exact: true }),
    ).toBeVisible();
    await expect(
      thread.getByRole("heading", {
        level: 3,
        name: new RegExp(triage.messages.linkedinConversation, "u"),
      }),
    ).toBeVisible();
    await expect(thread.getByText(fixture.messageBody)).toBeVisible();
    const decisions = thread.getByRole("group", {
      exact: true,
      name: triage.actions.region,
    });
    const reply = decisions.getByRole("button", { name: triage.actions.reply });
    await expect(reply).toHaveAttribute("aria-disabled", "true");
    // The suite's server leaves HEYREACH_MANUAL_REPLY_ENABLED blank.
    await expect(reply).toHaveAccessibleDescription(
      triage.linkedinReply.blocked.reply_disabled,
    );
    // aria-disabled keeps Reply focusable; a keyboard activation must still
    // open no composer.
    await reply.focus();
    await page.keyboard.press("Enter");
    await expect(
      thread.getByRole("textbox", { name: triage.reply.bodyLabel }),
    ).toHaveCount(0);
    await expect(
      thread.getByRole("textbox", { name: triage.linkedinReply.bodyLabel }),
    ).toHaveCount(0);
    await audit(page, testInfo, "linkedin-thread-1440");
  });
});
