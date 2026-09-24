import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import type { Page } from "@playwright/test";
import english from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { createTriageFixture, type TriageFixture } from "./triage-fixture";
import { driveSlackJourney } from "./slack-phase1-journey-fixture";
// Existing authenticated fixtures use the disposable CI Supabase port. Skip
// before fixture setup on developer machines; never touch the shared local stack.
test.skip(
  !providerFreeGithubCi(),
  "Requires the disposable GitHub CI database.",
);

const channelCopy = english.Product.Company.slack;
const triageCopy = english.Product.Triage;
async function submit(page: Page, fixture: TriageFixture) {
  await page.goto(
    `/triage?thread=${fixture.threads.interested.conversationId}`,
  );
  await page
    .getByRole("button", { name: triageCopy.actions.submit, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: triageCopy.submit.noteLabel, exact: true })
    .fill("Synthetic candidate asked to meet the team.");
  await dialog
    .getByRole("button", { name: triageCopy.submit.confirm, exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("[data-submission-delivery]")).toBeVisible();
}
/** Real browser actions and worker factories; provider effects are injected fakes, never seeded receipts. */
test("phase 1 connects, delivers once, withdraws and repairs failed delivery through real commands", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  driveSlackJourney(fixture, "probe");
  await page.goto(`/companies/${fixture.companySlug}`);
  const card = page.locator("[data-slack-channel-card]");
  await card
    .getByRole("button", { name: channelCopy.none.connect, exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: channelCopy.dialog.email })
    .fill("client.synthetic@example.invalid");
  await dialog
    .getByRole("button", { name: channelCopy.dialog.submit, exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveAttribute("data-slack-channel-card", "creating");
  expect(driveSlackJourney(fixture, "provision").channelStatus).toBe("pending");
  await page.reload();
  expect(driveSlackJourney(fixture, "check").channelStatus).toBe("connected");
  await page.reload();
  await expect(card).toHaveAttribute("data-slack-channel-card", "connected");

  await submit(page, fixture);
  const held = driveSlackJourney(fixture, "gate_off");
  expect(held).toMatchObject({
    status: "awaiting_delivery",
    holdReason: "gate_off",
    postCalls: 0,
  });
  const delivered = driveSlackJourney(fixture, "duplicate");
  expect(delivered).toMatchObject({
    status: "pending",
    rootPosts: 1,
    transcriptPosted: true,
    failureTasks: 0,
    safeStepResults: true,
    noLinkedin: true,
  });
  expect(delivered.transcriptPosts).toBeGreaterThan(0);
  await page.reload();
  const banner = page.locator("[data-submission-delivery]");
  expect(delivered.cardUrl).not.toBeNull();
  await expect(
    banner.getByRole("link", { name: triageCopy.client.openCard }),
  ).toHaveAttribute("href", delivered.cardUrl ?? "");
  await expect(banner).not.toContainText(
    "The email thread is still being posted.",
  );
  await banner
    .getByRole("button", { name: triageCopy.client.withdraw, exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: triageCopy.client.withdraw, exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const withdrawn = driveSlackJourney(fixture, "withdraw");
  expect(withdrawn).toMatchObject({
    status: "withdrawn",
    cardUpdated: true,
    updateCalls: 1,
    withdrawalNotices: 1,
  });
  expect(driveSlackJourney(fixture, "withdraw")).toMatchObject({
    updateCalls: 0,
    postCalls: 0,
  });
  await expect(banner).toHaveAttribute("data-submission-delivery", "withdrawn");

  await submit(page, fixture);
  const failed = driveSlackJourney(fixture, "fail");
  expect(failed).toMatchObject({
    status: "post_failed",
    failureTasks: 1,
    rootPosts: 5,
  });
  await page.reload();
  await banner
    .getByRole("button", { name: triageCopy.client.retry, exact: true })
    .click();
  await expect(banner).toHaveAttribute(
    "data-submission-delivery",
    "awaiting_delivery",
  );
  const repaired = driveSlackJourney(fixture, "duplicate");
  expect(repaired).toMatchObject({
    status: "pending",
    rootPosts: 1,
    transcriptPosted: true,
    failureTasks: 0,
    safeStepResults: true,
  });
  expect(repaired.submissionId).toBe(failed.submissionId);
  expect(repaired.cardTs).not.toBe(delivered.cardTs);
});
