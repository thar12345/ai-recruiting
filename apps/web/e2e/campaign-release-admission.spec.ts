import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createOutreachFixture,
  markSequenceClientReviewed,
  readCampaignLaunchFootprint,
  withSyntheticSendingApproval,
} from "./outreach-fixture";

const launch = englishMessages.Product.Outreach.sending.launch;

test("admits an exact-1 browser launch only into PostgreSQL and the outbox", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "published",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true, connectReadyInbox: true },
  );
  await markSequenceClientReviewed(
    fixture.roleId,
    syntheticSession.ids.memberId,
  );

  await withSyntheticSendingApproval(
    syntheticSession.ids.memberId,
    async () => {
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
        page.getByRole("status").filter({ hasText: launch.liveTitle }),
      ).toBeVisible();

      const after = await readCampaignLaunchFootprint(fixture.roleId);
      expect(after).toEqual({
        controlRequests: 0,
        launchOutboxEvents: 1,
        outboundMessages: 0,
        providerCampaigns: 1,
        providerEffects: before.providerEffects,
        releaseBatches: 0,
        sequenceEnrollments: 0,
        status: "launched",
        transitionCount: 1,
      });
    },
  );
});

test("shows missing candidate names before launch without creating sending intent", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createOutreachFixture(
    "published",
    syntheticSession.ids.memberId,
    {
      approveRoleBrain: true,
      connectReadyInbox: true,
      candidateFullName: "...",
    },
  );
  await markSequenceClientReviewed(
    fixture.roleId,
    syntheticSession.ids.memberId,
  );
  await withSyntheticSendingApproval(
    syntheticSession.ids.memberId,
    async () => {
      const before = await readCampaignLaunchFootprint(fixture.roleId);
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expect(
          page.getByRole("alert").filter({ hasText: launch.namesBlockedTitle }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: launch.action, exact: true }),
        ).toBeDisabled();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `candidate-name-blocker-${width}-axe`,
        });
        await testInfo.attach(`candidate-name-blocker-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      }
      expect(await readCampaignLaunchFootprint(fixture.roleId)).toEqual(before);
    },
  );
});

test("blocks missing sending approval before launch and on a forced submission", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createOutreachFixture(
    "published",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true, connectReadyInbox: true },
  );
  await markSequenceClientReviewed(
    fixture.roleId,
    syntheticSession.ids.memberId,
  );
  const before = await readCampaignLaunchFootprint(fixture.roleId);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await expect(
      page.getByRole("alert").filter({ hasText: launch.approvalRequiredTitle }),
    ).toBeVisible();
    const button = page.getByRole("button", {
      name: launch.action,
      exact: true,
    });
    await expect(button).toBeDisabled();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `sending-approval-${width}-axe`,
    });
    await testInfo.attach(`sending-approval-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  }
  const button = page.getByRole("button", { name: launch.action, exact: true });
  await button.evaluate((element) => {
    element.removeAttribute("disabled");
  });
  await button.click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: launch.approvalRequiredDescription }),
  ).toHaveCount(2);
  expect(await readCampaignLaunchFootprint(fixture.roleId)).toEqual(before);
});
