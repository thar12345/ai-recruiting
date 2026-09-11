import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import {
  createOutreachFixture,
  markSequenceClientReviewed,
  readCampaignLaunchFootprint,
} from "./outreach-fixture";

const launch = englishMessages.Product.Outreach.sending.launch;

test("admits an exact-1 browser launch only into PostgreSQL and the outbox", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "published",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  await markSequenceClientReviewed(
    fixture.roleId,
    syntheticSession.ids.memberId,
  );

  const before = await readCampaignLaunchFootprint(fixture.roleId);
  expect(before).toMatchObject({
    controlRequests: 0,
    launchOutboxEvents: 0,
    outboundMessages: 0,
    providerCampaigns: 0,
    releaseBatches: 0,
    sequenceEnrollments: 0,
    status: "draft",
    transitionCount: 0,
  });

  const response = await page.goto(`/roles/${fixture.roleId}/outreach`);
  expect(response?.status()).toBe(200);
  await expect(
    page.getByText(launch.runtimeUnavailableDescription, { exact: true }),
  ).toHaveCount(0);

  const launchButton = page.getByRole("button", {
    exact: true,
    name: launch.action,
  });
  await expect(launchButton).toBeEnabled();
  await launchButton.click();

  await expect(
    page.getByRole("alert").filter({ hasText: launch.feedback.launched }),
  ).toContainText(launch.feedback.launched);
  await expect(
    page.getByRole("heading", { exact: true, name: launch.liveTitle }),
  ).toBeVisible();

  const after = await readCampaignLaunchFootprint(fixture.roleId);
  expect(after).toEqual({
    controlRequests: 0,
    launchOutboxEvents: 1,
    outboundMessages: 0,
    providerCampaigns: 0,
    providerEffects: before.providerEffects,
    releaseBatches: 0,
    sequenceEnrollments: 0,
    status: "launched",
    transitionCount: 1,
  });
});
