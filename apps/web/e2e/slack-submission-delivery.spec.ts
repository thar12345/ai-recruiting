import type { Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  createDeliveryFixture,
  readDeliveryFixtureStatus,
  setDeliveryFixtureState,
  type DeliveryFixture,
} from "./slack-submission-delivery-fixture";

const copy = englishMessages.Product.Triage.client;

async function openThread(page: Page, fixture: DeliveryFixture) {
  await page.goto(
    `/triage?thread=${fixture.threads.interested.conversationId}`,
  );
  const region = await waitForLandmark(
    workspaceMain(page).getByRole("region", {
      name: fixture.threads.interested.candidateName,
      exact: true,
    }),
  );
  const banner = region.locator("[data-submission-delivery]");
  await expect(banner).toBeVisible();
  return banner;
}

async function expectMemberLine(
  page: Page,
  fixture: DeliveryFixture,
  line: RegExp,
) {
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const region = page.getByRole("region", {
    name: englishMessages.Product.Outreach.members.title,
    exact: true,
  });
  const row = region
    .getByRole("row")
    .filter({ hasText: fixture.threads.interested.candidateName });
  await expect(row.getByText("Replied", { exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: line })).toHaveAttribute(
    "href",
    `/triage?thread=${fixture.threads.interested.conversationId}`,
  );
}

test.describe("stored Slack submission delivery", () => {
  test("a held submission can be withdrawn before its card posts", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createDeliveryFixture(syntheticSession.ids, "held");
    const banner = await openThread(page, fixture);
    await expect(banner).toContainText(
      `Waiting for ${fixture.companyName} to join Slack.`,
    );
    await banner
      .getByRole("button", { name: copy.withdraw, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("This stops delivery.");
    expect(await readDeliveryFixtureStatus(fixture.submissionId)).toBe(
      "awaiting_delivery",
    );
    await dialog
      .getByRole("button", { name: copy.withdraw, exact: true })
      .click();
    await expect(banner).toHaveAttribute(
      "data-submission-delivery",
      "withdrawn",
    );
    await expect
      .poll(() => readDeliveryFixtureStatus(fixture.submissionId))
      .toBe("withdrawn");
    await page.reload();
    await expect(banner).toHaveAttribute(
      "data-submission-delivery",
      "withdrawn",
    );
  });

  test("OS15–17 / OS28–29 hold, posting, failure and explicit retry", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createDeliveryFixture(syntheticSession.ids, "held");
    let banner = await openThread(page, fixture);
    await expect(banner).toContainText(
      `Waiting for ${fixture.companyName} to join Slack.`,
    );
    await expect(banner).toContainText(copy.reasons.botRemoved);
    await expect(
      banner.getByRole("link", { name: copy.openCompany }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);
    await expect(
      banner.getByRole("button", { name: copy.retry, exact: true }),
    ).toHaveCount(0);
    await expectMemberLine(page, fixture, /waiting for .* to join Slack\.$/u);

    await setDeliveryFixtureState(fixture, "posting");
    banner = await openThread(page, fixture);
    await expect(banner).toContainText("Posting to Slack…");
    await setDeliveryFixtureState(fixture, "failed");
    await page.reload();
    await expect(banner).toContainText(
      "Could not deliver: bot not in channel.",
    );
    await expectMemberLine(page, fixture, /could not deliver\.$/u);
    banner = await openThread(page, fixture);
    await banner.getByRole("button", { name: copy.retry, exact: true }).click();
    await expect
      .poll(() => readDeliveryFixtureStatus(fixture.submissionId))
      .toBe("awaiting_delivery");
    await expect(banner).toContainText("Posting to Slack…");
  });

  test("OS18–22 / OS30,33 preserve the card link, delayed transcript and confirmed withdrawal", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createDeliveryFixture(
      syntheticSession.ids,
      "pending",
    );
    let banner = await openThread(page, fixture);
    await expect(banner).toContainText("2 days.");
    await expect(banner).toContainText(
      "The email thread is still being posted.",
    );
    await expect(
      banner.getByRole("link", { name: copy.openCard }),
    ).toHaveAttribute(
      "href",
      /^https:\/\/synthetic\.slack\.com\/archives\/C0SYNTH\/p[0-9]+$/u,
    );
    await expectMemberLine(page, fixture, /With .* · 2d\.$/u);
    banner = await openThread(page, fixture);
    await banner
      .getByRole("button", { name: copy.withdraw, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(
      "The card in Slack will show as withdrawn and lose its buttons.",
    );
    expect(await readDeliveryFixtureStatus(fixture.submissionId)).toBe(
      "pending",
    );
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "slack-withdraw-dialog-axe",
    });
    await dialog
      .getByRole("button", { name: copy.withdraw, exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(banner).toHaveAttribute(
      "data-submission-delivery",
      "withdrawn",
    );
    await expect(banner).toContainText("Withdrawn by Synthetic Operator");
    await expect(banner.getByRole("link", { name: copy.openCard })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("button", {
        name: englishMessages.Product.Triage.actions.submit,
        exact: true,
      }),
    ).toBeVisible();
    await expectMemberLine(page, fixture, /^Withdrawn .*\.$/u);
  });
});
