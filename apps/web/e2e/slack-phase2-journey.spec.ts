import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import type { Page } from "@playwright/test";

import english from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { createTriageFixture, type TriageFixture } from "./triage-fixture";
import { driveSlackJourney } from "./slack-phase1-journey-fixture";
import { driveSlackPhase2Journey } from "./slack-phase2-journey-fixture";

// The signed-in Member and all product history live only in CI's disposable
// Supabase. Provider calls below are injected fakes in the test-only runners.
test.skip(
  !providerFreeGithubCi(),
  "Requires the disposable GitHub CI database.",
);

const companyCopy = english.Product.Company.slack;
const triageCopy = english.Product.Triage;

async function deliveredSubmission(page: Page, fixture: TriageFixture) {
  driveSlackJourney(fixture, "probe");
  await page.goto(`/companies/${fixture.companySlug}`);
  const card = page.locator("[data-slack-channel-card]");
  await card.getByRole("button", { name: companyCopy.none.connect }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: companyCopy.dialog.email })
    .fill("client.synthetic@example.invalid");
  await dialog.getByRole("button", { name: companyCopy.dialog.submit }).click();
  await expect(dialog).toHaveCount(0);
  expect(driveSlackJourney(fixture, "provision").channelStatus).toBe("pending");
  expect(driveSlackJourney(fixture, "check").channelStatus).toBe("connected");

  const thread = fixture.threads.interested;
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await page
    .getByRole("button", { name: triageCopy.actions.submit, exact: true })
    .click();
  const submit = page.getByRole("dialog");
  await submit
    .getByRole("textbox", { name: triageCopy.submit.noteLabel })
    .fill("Synthetic candidate requested a client conversation.");
  await submit.getByRole("button", { name: triageCopy.submit.confirm }).click();
  await expect(submit).toHaveCount(0);
  const delivery = driveSlackJourney(fixture, "duplicate");
  expect(delivery).toMatchObject({ status: "pending", rootPosts: 1 });
  if (delivery.submissionId === null) throw new Error("Submission missing");
  await page.reload();
  await expect(page.locator("[data-submission-delivery]")).toHaveAttribute(
    "data-submission-delivery",
    "pending",
  );
  return delivery.submissionId;
}

test("phase 2 records approval, refuses wrong presses, updates the card and shows thread edits", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  const submissionId = await deliveredSubmission(page, fixture);
  expect(driveSlackPhase2Journey(submissionId, "own_team")).toMatchObject({
    outcome: "provena_member",
    submissionStatus: "pending",
    feedbackCount: 0,
  });
  expect(driveSlackPhase2Journey(submissionId, "empty_pass")).toMatchObject({
    outcome: "empty_pass",
    submissionStatus: "pending",
  });
  expect(driveSlackPhase2Journey(submissionId, "approve")).toMatchObject({
    outcome: "recorded",
    submissionStatus: "approved",
    decision: "approve",
    feedbackCount: 0,
  });
  expect(driveSlackPhase2Journey(submissionId, "second_press")).toMatchObject({
    outcome: "already_decided",
    submissionStatus: "approved",
    decision: "approve",
  });
  expect(driveSlackJourney(fixture, "update_card")).toMatchObject({
    cardUpdated: true,
    updateCalls: 1,
  });
  await page.reload();
  await expect(page.getByText(/Approved by Synthetic Client/u)).toBeVisible();

  const reply = driveSlackPhase2Journey(submissionId, "thread_reply");
  expect(reply.outcome).toBe("applied");
  if (reply.messageTs === null)
    throw new Error("Slack reply timestamp missing");
  expect(
    driveSlackPhase2Journey(submissionId, "thread_edit", reply.messageTs),
  ).toMatchObject({ outcome: "applied", revisionCount: 1 });
  expect(
    driveSlackPhase2Journey(submissionId, "thread_delete", reply.messageTs),
  ).toMatchObject({ outcome: "applied", revisionCount: 2 });
  await page.reload();
  await expect(
    page.getByText("Synthetic client edited the question."),
  ).not.toBeVisible();
  const threadTrigger = page.getByRole("button", {
    name: triageCopy.client.thread.open,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await threadTrigger.click();
  const slackThread = page.getByRole("dialog", {
    name: triageCopy.client.thread.title,
  });
  await expect(
    slackThread.getByText("Synthetic client edited the question."),
  ).toBeVisible();
  await expect(
    slackThread.getByText(triageCopy.client.thread.edited, { exact: true }),
  ).toBeVisible();
  await expect(
    slackThread.getByText(triageCopy.client.thread.deleted),
  ).toBeVisible();

  await expect(slackThread).not.toHaveAttribute("data-starting-style", "");
  await expect(slackThread).toHaveCSS("opacity", "1");
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(slackThread).toBeVisible();
    const bounds = await slackThread.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.width).toBeLessThanOrEqual(width);
    expect(
      await slackThread.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await testInfo.attach(`slack-thread-${width}`, {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }

  await slackThread
    .getByRole("button", { name: english.Product.Common.close })
    .click();
  await expect(slackThread).not.toBeVisible();
  await expect(threadTrigger).toBeFocused();

  await page.goto("/tasks");
  await expect(page.getByRole("list", { name: "Open tasks" })).toContainText(
    `${fixture.companyName} approved`,
  );
});

test("phase 2 passes with an already-known reason and records a Member correction", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  const submissionId = await deliveredSubmission(page, fixture);
  expect(driveSlackPhase2Journey(submissionId, "already_known")).toMatchObject({
    outcome: "recorded",
    submissionStatus: "passed",
    decision: "pass",
    feedbackCount: 1,
    suppressionCount: 1,
  });
  expect(driveSlackJourney(fixture, "update_card")).toMatchObject({
    cardUpdated: true,
    updateCalls: 1,
  });
  await page.reload();
  await expect(page.getByText(/Passed by Synthetic Client/u)).toBeVisible();
  await expect(
    page.getByText(/was added to .*do-not-contact list/u),
  ).toBeVisible();
  await page
    .getByRole("button", { name: triageCopy.client.correction.open })
    .click();
  const dialog = page.getByRole("dialog", {
    name: triageCopy.client.correction.title.replace(
      "{company}",
      fixture.companyName,
    ),
  });
  await dialog
    .getByRole("textbox", {
      name: triageCopy.client.correction.noteLabel.replace(
        "{company}",
        fixture.companyName,
      ),
    })
    .fill("The client clarified that the candidate should be approved.");
  await dialog
    .getByRole("button", { name: triageCopy.client.correction.record })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/Correction recorded by/u)).toBeVisible();
  await page.goto("/tasks");
  await expect(page.getByRole("list", { name: "Open tasks" })).toContainText(
    `${fixture.companyName} approved`,
  );
});
