import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import type { Locator, Page } from "@playwright/test";

import english from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
import { driveSlackJourney } from "./slack-phase1-journey-fixture";
import { driveSlackPhase2Journey } from "./slack-phase2-journey-fixture";
import { deliverSyntheticIntro } from "./slack-phase3-intro-fixture";
import {
  archiveJourneyRole,
  readJourneyState,
  setJourneySchedulingLink,
} from "./slack-phase3-journey-fixture";
import {
  createTriageFixture,
  prepareReplyableThread,
  readLatestReplySend,
  readTriageThread,
  recordFollowUpReply,
  type TriageFixture,
} from "./triage-fixture";

// Every actor, mailbox, calendar link and Slack channel is synthetic. The
// registered worker's reply-send claim/settle runs through its injected fake.
test.skip(
  !providerFreeGithubCi(),
  "Requires the disposable GitHub CI database.",
);

const companyCopy = english.Product.Company.slack;
const triageCopy = english.Product.Triage;
const schedulingUrl = "https://cal.com/provena-qa/intro";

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
  return delivery.submissionId;
}

function introComposer(page: Page, candidateName: string): Locator {
  return page.getByRole("group", {
    name: triageCopy.reply.region.replace("{candidate}", candidateName),
  });
}

test("approved Slack card leads to one edited intro, then a plain reply to the candidate", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  const thread = fixture.threads.interested;
  await setJourneySchedulingLink(fixture.roleId, schedulingUrl);
  await prepareReplyableThread(thread.conversationId);
  const submissionId = await deliveredSubmission(page, fixture);
  expect(driveSlackPhase2Journey(submissionId, "approve")).toMatchObject({
    outcome: "recorded",
    submissionStatus: "approved",
  });
  expect((await readJourneyState(submissionId)).taskStatus).toBe("open");

  await page.goto("/tasks");
  const task = page
    .getByRole("list", { name: "Open tasks" })
    .getByRole("link")
    .filter({ hasText: `${fixture.companyName} approved` });
  await expect(task).toBeVisible();
  await task.click();
  const composer = introComposer(page, thread.candidateName);
  const body = composer.getByRole("textbox", {
    name: triageCopy.reply.bodyLabel,
  });
  await expect(composer.getByText(triageCopy.intro.templatePill)).toBeVisible();
  await expect(body).toHaveValue(new RegExp(schedulingUrl, "u"));
  await expect(page.getByText(triageCopy.intro.sendBelow)).toBeVisible();
  const edited = `Hi ${thread.candidateName.split(" ")[0]}, ${fixture.companyName} would like to meet you. Pick a time at ${schedulingUrl}. Looking forward to it, your Provena team.`;
  await body.fill(edited);
  await composer.getByRole("button", { name: triageCopy.reply.send }).click();
  let sendId: string | null = null;
  await expect
    .poll(async () => {
      const send = await readLatestReplySend(thread.conversationId);
      sendId = send?.status === "queued" ? send.sendId : null;
      return sendId !== null;
    })
    .toBe(true);
  if (sendId === null) throw new Error("Intro send missing");
  expect(await readJourneyState(submissionId)).toMatchObject({
    introSendCount: 1,
    introSendIsIntro: true,
    pipelineState: "client_approved",
    taskStatus: "open",
  });
  const introSentBanner = page.getByText(/Intro sent/u).first();
  await expect(introSentBanner).toHaveCount(0);
  expect(deliverSyntheticIntro(sendId)).toMatchObject({
    firstOutcome: "sent",
    duplicateOutcome: "stale",
    isIntro: true,
    fakeRequests: 1,
    providerEffects: 1,
  });
  await expect
    .poll(async () => readJourneyState(submissionId))
    .toMatchObject({
      introSendCount: 1,
      introSendIsIntro: true,
      introSendStatus: "sent",
      deliveredIntroBody: edited,
      pipelineState: "introduced",
      submissionStatus: "approved",
      taskStatus: "completed",
    });
  // Let the real twenty-second Triage tick surface the settled intro without
  // navigation or reload. Allow two ticks plus rendering time on the CI worker.
  await expect(introSentBanner).toBeVisible({ timeout: 45_000 });
  await page.goto("/tasks");
  await expect(
    page
      .getByRole("list", { name: "Open tasks" })
      .getByText(`${fixture.companyName} approved`, { exact: false }),
  ).toHaveCount(0);
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const memberRow = page
    .getByRole("region", { name: english.Product.Outreach.members.title })
    .getByRole("row")
    .filter({ hasText: thread.candidateName });
  await expect(memberRow.getByText("Replied", { exact: true })).toBeVisible();
  await expect(
    memberRow.getByRole("link", { name: /^Approved /u }),
  ).toBeVisible();

  await recordFollowUpReply(
    thread.conversationId,
    "Synthetic candidate asks for a different time after the introduction.",
  );
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("unread");
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await expect(page.getByText(/Intro sent/u).first()).toBeVisible();
  const submitAgain = page.getByRole("button", {
    name: triageCopy.actions.submit,
    exact: true,
  });
  await expect(submitAgain).toBeDisabled();
  await page
    .getByRole("button", { name: triageCopy.actions.reply, exact: true })
    .click();
  await expect(
    introComposer(page, thread.candidateName).getByText(
      triageCopy.intro.templatePill,
    ),
  ).toHaveCount(0);
  await expect(
    introComposer(page, thread.candidateName).getByRole("textbox", {
      name: triageCopy.reply.bodyLabel,
    }),
  ).toHaveValue("");
});

test("missing scheduling link leaves an empty intro until the Role gains one", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  const thread = fixture.threads.interested;
  await setJourneySchedulingLink(fixture.roleId, null);
  await prepareReplyableThread(thread.conversationId);
  const submissionId = await deliveredSubmission(page, fixture);
  expect(driveSlackPhase2Journey(submissionId, "approve").outcome).toBe(
    "recorded",
  );
  await page.goto(`/triage?thread=${thread.conversationId}`);
  const composer = introComposer(page, thread.candidateName);
  await expect(page.getByText(triageCopy.intro.noSchedulingLink)).toBeVisible();
  await expect(
    composer.getByRole("textbox", { name: triageCopy.reply.bodyLabel }),
  ).toHaveValue("");
  const addSchedulingLink = page.getByRole("link", {
    name: triageCopy.intro.addSchedulingLink,
  });
  await expect(addSchedulingLink).toHaveAttribute(
    "href",
    `/roles/${fixture.roleId}`,
  );
  await expectHydrated(addSchedulingLink);
  await addSchedulingLink.click();
  await expect(page).toHaveURL(new RegExp(`/roles/${fixture.roleId}$`, "u"));
  const editSchedulingLink = page.getByRole("button", {
    name: "Edit Scheduling link",
  });
  await expectHydrated(editSchedulingLink);
  await editSchedulingLink.click();
  await page
    .getByRole("textbox", { name: "Scheduling link value" })
    .fill(schedulingUrl);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Open Scheduling link" }),
  ).toBeVisible();
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await expect(
    introComposer(page, thread.candidateName).getByRole("textbox", {
      name: triageCopy.reply.bodyLabel,
    }),
  ).toHaveValue(new RegExp(schedulingUrl, "u"));
  await introComposer(page, thread.candidateName).screenshot({
    path: testInfo.outputPath("scheduling-link-prefilled.png"),
  });
});

test("archiving a Role withdraws its pending Slack card", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createTriageFixture(syntheticSession.ids.memberId);
  const submissionId = await deliveredSubmission(page, fixture);
  const thread = fixture.threads.interested;
  // Reopen the submitted thread before archive so its decision row remains
  // visible, as in the HG-4 browser finding.
  await recordFollowUpReply(
    thread.conversationId,
    "Synthetic candidate follows up before the Role is archived.",
  );
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("unread");
  await archiveJourneyRole(fixture.roleId);
  expect((await readJourneyState(submissionId)).submissionStatus).toBe(
    "withdrawn",
  );
  expect(driveSlackJourney(fixture, "update_card")).toMatchObject({
    status: "withdrawn",
    cardUpdated: true,
    updateCalls: 1,
  });
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await expect(page.locator("[data-submission-delivery]")).toHaveAttribute(
    "data-submission-delivery",
    "withdrawn",
  );
  const decisions = page.getByRole("group", {
    exact: true,
    name: triageCopy.actions.region,
  });
  // The archived Role's late reply is read and can still be closed; only
  // Submit stays off.
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("open");
  await expect(
    decisions.getByRole("button", {
      exact: true,
      name: triageCopy.actions.submit,
    }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    decisions.getByText(triageCopy.actions.reason.owner_inactive),
  ).toBeVisible();
  for (const name of [
    triageCopy.actions.decline,
    triageCopy.actions.not_interested,
  ]) {
    await expect(
      decisions.getByRole("button", { exact: true, name }),
    ).not.toHaveAttribute("aria-disabled", "true");
  }
  await expect(
    page.getByRole("button", { name: triageCopy.thread.overflow.label }),
  ).toHaveCount(0);
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ height, width });
    await decisions
      .getByRole("button", { exact: true, name: triageCopy.actions.submit })
      .scrollIntoViewIfNeeded();
    await testInfo.attach(`archived-role-thread-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  }
  await page.reload();
  await expect(
    decisions.getByRole("button", { name: triageCopy.actions.submit }),
  ).toHaveAttribute("aria-disabled", "true");
  expect((await readJourneyState(submissionId)).submissionStatus).toBe(
    "withdrawn",
  );
});
