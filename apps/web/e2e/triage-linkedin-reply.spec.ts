import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  acceptLinkedInReply,
  createTriageLinkedInReviewFixture,
  readLinkedInReviewOutcome,
  readLinkedInTriageReplyCount,
  type TriageLinkedInReviewFixture,
} from "./triage-linkedin-review-fixture";

/**
 * PRO-619 on the Triage suite's server, where `HEYREACH_MANUAL_REPLY_ENABLED`
 * is blank and the database's dispatch authority is still the stub: a linked
 * LinkedIn conversation stays readable, and its Reply says truthfully that
 * replying from Provena is not available yet. No composer opens and nothing
 * is queued, so nothing can read as sent.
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

/** Links the held message through the review panel and returns its id. */
async function linkHeldMessage(
  page: Page,
  fixture: TriageLinkedInReviewFixture,
): Promise<string> {
  const params = new URLSearchParams({
    review: fixture.observationId,
    role: fixture.roleId,
    scope: "all_roles",
    tab: "unmatched",
  });
  await page.goto(`/triage?${params.toString()}`);
  const panel = await waitForLandmark(
    workspaceMain(page).getByRole("region", {
      exact: true,
      name: review.panel.title,
    }),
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
  await panel.getByRole("button", { name: review.panel.link.confirm }).click();
  await expect(
    workspaceMain(page)
      .getByRole("region", { exact: true, name: review.panel.resolvedTitle })
      .getByRole("status"),
  ).toHaveText(review.panel.linked);
  const stored = await readLinkedInReviewOutcome(fixture.observationId);
  const messageId = stored.message_id ?? "";
  expect(messageId).not.toBe("");
  expect(stored.conversation_id).not.toBeNull();
  await acceptLinkedInReply(messageId);
  // Whether the conversation opened at link time depends on its intake, so
  // the spec follows it by address once the intake has run.
  await page.goto(`/triage?thread=${stored.conversation_id ?? ""}`);
  return messageId;
}

function threadRegion(
  page: Page,
  fixture: TriageLinkedInReviewFixture,
): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: fixture.candidateName,
  });
}

test.describe("Triage LinkedIn reply", () => {
  let fixture: TriageLinkedInReviewFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageLinkedInReviewFixture(
      syntheticSession.ids.memberId,
    );
  });

  for (const width of [1440, 320]) {
    test(`says LinkedIn replies are not available yet, opens no composer and queues nothing at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const messageId = await linkHeldMessage(page, fixture);
      const thread = await waitForLandmark(threadRegion(page, fixture));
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
      const reply = decisions.getByRole("button", {
        name: triage.actions.reply,
      });
      await expect(reply).toHaveAttribute("aria-disabled", "true");
      await expect(reply).toHaveAccessibleDescription(
        triage.linkedinReply.blocked.reply_disabled,
      );
      await expect(
        decisions.getByText(triage.linkedinReply.blocked.reply_disabled),
      ).toBeVisible();

      // Still a keyboard stop with its reason, and pressing it opens nothing.
      await reply.focus();
      await expect(reply).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        thread.getByRole("region", { name: triage.linkedinReply.heading }),
      ).toHaveCount(0);
      await expect(thread.getByRole("textbox")).toHaveCount(0);
      for (const status of Object.values(triage.linkedinReply.bubble)) {
        if (!status.includes("{")) {
          await expect(thread.getByText(status, { exact: true })).toHaveCount(
            0,
          );
        }
      }
      await audit(page, testInfo, `linkedin-reply-unavailable-${width}`);

      expect(await readLinkedInTriageReplyCount(messageId)).toBe(0);
      await page.reload();
      await expect(
        (await waitForLandmark(threadRegion(page, fixture)))
          .getByRole("group", { exact: true, name: triage.actions.region })
          .getByRole("button", { name: triage.actions.reply }),
      ).toHaveAccessibleDescription(
        triage.linkedinReply.blocked.reply_disabled,
      );
    });
  }
});
