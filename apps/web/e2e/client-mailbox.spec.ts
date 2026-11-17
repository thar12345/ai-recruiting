import type { Locator, Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createClientMailboxFixture,
  expireSyntheticClientMailboxAuthorization,
  readSyntheticClientMailbox,
  settleSyntheticClientMailbox,
} from "./client-mailbox-fixture";

const copy = englishMessages.Product.Outreach.clientMailbox;
const publicCopy = englishMessages.Product.MailboxConnection;
const sendingCopy = englishMessages.Product.Outreach.sending;

async function fillInvitation(dialog: Locator, email: string) {
  await dialog.getByLabel(copy.email, { exact: true }).fill(email);
  await dialog.getByLabel(copy.firstName).fill("Jamie");
  await dialog.getByLabel(copy.lastName).fill("Example");
  await dialog.getByLabel(copy.senderTitle).fill("Founder");
  await dialog.getByRole("button", { name: copy.create, exact: true }).click();
  await expect(dialog.getByLabel(copy.connectionLink)).toBeVisible();
  return {
    connectionUrl: await dialog.getByLabel(copy.connectionLink).inputValue(),
    adminUrl: await dialog.getByLabel(copy.adminLink).inputValue(),
  };
}

async function openAddMailbox(page: Page) {
  await page
    .getByRole("button", { name: sendingCopy.addMailbox.trigger, exact: true })
    .click();
  return waitForLandmark(
    page.getByRole("dialog", {
      name: sendingCopy.addMailbox.title,
      exact: true,
    }),
  );
}

async function completeSyntheticConnection(page: Page, email: string) {
  await page
    .getByRole("button", { name: publicCopy.connect, exact: true })
    .click();
  await expect(page.getByText(publicCopy.pendingTitle)).toBeVisible();
  await settleSyntheticClientMailbox(email, "initialize");
  await settleSyntheticClientMailbox(email, "connected");
  await page.reload();
  await expect(page.getByText(publicCopy.completeTitle)).toBeVisible();
}

test.use({
  viewport: { width: 1440, height: 1000 },
  video: { mode: "on", size: { width: 1440, height: 1000 } },
});

for (const width of [1440, 320]) {
  test(`connects a company inbox without starting outreach at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createClientMailboxFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/companies/${fixture.companySlug}`);
    await page
      .getByRole("button", { name: copy.connectEmail, exact: true })
      .click();
    const card = await waitForLandmark(
      page.getByRole("dialog", { name: copy.connectTitle, exact: true }),
    );
    const { connectionUrl, adminUrl } = await fillInvitation(
      card,
      fixture.email,
    );
    await testInfo.attach(`client-invite-${width}`, {
      body: await card.screenshot(),
      contentType: "image/png",
    });
    const client = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
      recordVideo: {
        dir: testInfo.outputPath(`client-${width}-video`),
        size: { width, height: 1000 },
      },
    });
    try {
      const publicPage = await client.newPage();
      const response = await publicPage.goto(adminUrl);
      expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
      await expect(publicPage.getByRole("heading", { level: 1 })).toHaveText(
        publicCopy.adminTitle,
      );
      await expect(
        publicPage.getByRole("button", { name: publicCopy.connect }),
      ).toHaveCount(0);
      await testInfo.attach(`client-admin-help-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        page: publicPage,
        testInfo,
        attachmentName: `client-admin-help-axe-${width}`,
      });
      await publicPage.goto(connectionUrl);
      await expect(
        publicPage.getByText(publicCopy.privacyDescription),
      ).toBeVisible();
      await testInfo.attach(`client-consent-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        page: publicPage,
        testInfo,
        attachmentName: `client-consent-axe-${width}`,
      });
      await publicPage.emulateMedia({ colorScheme: "dark" });
      await expect(publicPage.locator("html")).toHaveClass(/dark/u);
      await expectNoAccessibilityViolations({
        page: publicPage,
        testInfo,
        attachmentName: `client-consent-dark-axe-${width}`,
      });
      await testInfo.attach(`client-consent-dark-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await publicPage.emulateMedia({ colorScheme: "light" });
      await expect(publicPage.locator("html")).not.toHaveClass(/dark/u);
      await publicPage
        .getByRole("button", { name: publicCopy.connect, exact: true })
        .click();
      await expect(publicPage.getByText(publicCopy.pendingTitle)).toBeVisible();
      await testInfo.attach(`client-preparing-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await settleSyntheticClientMailbox(fixture.email, "initialize");
      await publicPage.reload();
      await expect(
        publicPage.getByRole("link", {
          name: publicCopy.connect,
          exact: true,
        }),
      ).toHaveAttribute("href", /^https:\/\/accounts\.google\.com\//u);
      await testInfo.attach(`client-google-ready-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        page: publicPage,
        testInfo,
        attachmentName: `client-google-ready-axe-${width}`,
      });
      // No Google navigation or credentials: fixture supplies the provider's
      // exact address response through the worker's protected settlement door.
      await settleSyntheticClientMailbox(fixture.email, "connected");
      await publicPage.reload();
      await expect(
        publicPage.getByText(publicCopy.completeTitle),
      ).toBeVisible();
      await testInfo.attach(`client-connected-${width}`, {
        body: await publicPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        page: publicPage,
        testInfo,
        attachmentName: `client-connected-axe-${width}`,
      });
      expect(await readSyntheticClientMailbox(fixture.email)).toMatchObject({
        status: "connected",
        company_id: fixture.companyId,
        role_id: null,
        assignment_count: 0,
        connection_count: 1,
        origin: "client_connected",
        effective_daily_cap: 75,
        warmup_enabled: false,
        launch_count: 0,
      });
      expect(
        await publicPage.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const video = publicPage.video();
      await publicPage.close();
      if (video !== null)
        await testInfo.attach(`client-public-journey-${width}`, {
          path: await video.path(),
          contentType: "video/webm",
        });
    } finally {
      await client.close();
    }
    await page.goto(`/companies/${fixture.companySlug}`);
    const inventory = await waitForLandmark(
      page.getByRole("region", { name: copy.title, exact: true }),
    );
    await expect(
      inventory.getByText(copy.unassigned, { exact: true }),
    ).toBeVisible();
    await testInfo.attach(`client-company-unassigned-${width}`, {
      body: await inventory.screenshot(),
      contentType: "image/png",
    });
  });

  test(`reuses, transfers and disconnects a company inbox at ${width}px`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createClientMailboxFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/companies/${fixture.companySlug}`);
    await page
      .getByRole("button", { name: copy.connectEmail, exact: true })
      .click();
    const invitation = await waitForLandmark(
      page.getByRole("dialog", { name: copy.connectTitle, exact: true }),
    );
    const { connectionUrl } = await fillInvitation(invitation, fixture.email);
    await page.goto(connectionUrl);
    await completeSyntheticConnection(page, fixture.email);
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const add = await openAddMailbox(page);
    await expect(
      page.getByRole("region", { name: copy.title, exact: true }),
    ).toHaveCount(0);
    await add
      .getByRole("button", { name: copy.options.available, exact: true })
      .click();
    await expect(add.getByText(fixture.email, { exact: true })).toBeVisible();
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `client-available-axe-${width}`,
    });
    await testInfo.attach(`client-available-${width}`, {
      body: await add.screenshot(),
      contentType: "image/png",
    });
    await add.getByRole("button", { name: copy.useInbox, exact: true }).click();
    await expect
      .poll(() => readSyntheticClientMailbox(fixture.email))
      .toMatchObject({
        company_id: fixture.companyId,
        role_id: fixture.roleId,
        assignment_count: 1,
        connection_count: 1,
        launch_count: 0,
      });
    await page.goto(`/roles/${fixture.nextRoleId}/outreach`);
    const nextAdd = await openAddMailbox(page);
    await nextAdd
      .getByRole("button", { name: copy.options.available, exact: true })
      .click();
    await expect(nextAdd.getByText(copy.availableEmpty)).toBeVisible();
    await expect(nextAdd.getByText(fixture.email, { exact: true })).toHaveCount(
      0,
    );
    await expect(
      nextAdd.getByRole("button", { name: copy.useInbox, exact: true }),
    ).toHaveCount(0);
    await testInfo.attach(`client-assigned-unavailable-${width}`, {
      body: await nextAdd.screenshot(),
      contentType: "image/png",
    });
    await page.goto(`/companies/${fixture.companySlug}`);
    const nextCard = await waitForLandmark(
      page.getByRole("region", { name: copy.title, exact: true }),
    );
    await nextCard
      .getByRole("button", { name: copy.transfer, exact: true })
      .click();
    const dialog = await waitForLandmark(
      page.getByRole("dialog", { name: copy.assignTitle, exact: true }),
    );
    await dialog
      .getByRole("radiogroup", { name: copy.targetRole, exact: true })
      .getByRole("radio", { name: fixture.nextRoleTitle, exact: true })
      .check();
    await dialog
      .getByRole("radio", { name: copy.followups.finish, exact: false })
      .check();
    await testInfo.attach(`client-reassign-${width}`, {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { name: copy.confirm, exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(
      nextCard.getByText(fixture.nextRoleTitle, { exact: true }),
    ).toBeVisible();
    expect(await readSyntheticClientMailbox(fixture.email)).toMatchObject({
      company_id: fixture.companyId,
      role_id: fixture.nextRoleId,
      assignment_count: 2,
      connection_count: 1,
      launch_count: 0,
    });
    await nextCard
      .getByRole("button", { name: copy.disconnect, exact: true })
      .click();
    const disconnect = await waitForLandmark(page.getByRole("dialog"));
    await disconnect
      .getByRole("button", { name: copy.confirm, exact: true })
      .click();
    await expect(
      nextCard.getByText(copy.statuses.disconnecting, { exact: true }),
    ).toBeVisible();
    await settleSyntheticClientMailbox(fixture.email, "disconnect");
    await page.reload();
    await expect(
      nextCard.getByText(copy.statuses.disconnected, { exact: true }),
    ).toBeVisible();
    expect(await readSyntheticClientMailbox(fixture.email)).toMatchObject({
      status: "disconnected",
      assignment_count: 2,
      launch_count: 0,
    });
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `client-management-axe-${width}`,
    });
    await testInfo.attach(`client-disconnected-${width}`, {
      body: await nextCard.screenshot(),
      contentType: "image/png",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("rejects administrator capabilities and wrong Google addresses, and revokes both links", async ({
  page,
  browser,
  syntheticSession,
  baseURL,
}, testInfo) => {
  const fixture = await createClientMailboxFixture(
    syntheticSession.ids.memberId,
  );
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const invitation = await openAddMailbox(page);
  await invitation
    .getByRole("button", { name: copy.options.connect, exact: true })
    .click();
  const { connectionUrl, adminUrl } = await fillInvitation(
    invitation,
    fixture.email,
  );
  const card = page.getByRole("region", { name: copy.title, exact: true });
  const client = await browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    viewport: { width: 320, height: 1000 },
    recordVideo: {
      dir: testInfo.outputPath("client-remediation-video"),
      size: { width: 320, height: 1000 },
    },
  });
  try {
    const publicPage = await client.newPage();
    await publicPage.goto(adminUrl.replace("/admin/", "/"));
    await expect(
      publicPage.getByText(publicCopy.unavailableTitle),
    ).toBeVisible();
    await expect(
      publicPage.getByRole("button", { name: publicCopy.connect }),
    ).toHaveCount(0);
    await publicPage.goto(connectionUrl);
    await publicPage
      .getByRole("button", { name: publicCopy.connect, exact: true })
      .click();
    await expect(publicPage.getByText(publicCopy.pendingTitle)).toBeVisible();
    await settleSyntheticClientMailbox(fixture.email, "initialize");
    await settleSyntheticClientMailbox(fixture.email, "wrong_email");
    await publicPage.reload();
    await expect(
      publicPage.getByText(publicCopy.remediationTitle),
    ).toBeVisible();
    expect(await readSyntheticClientMailbox(fixture.email)).toBeNull();
    await testInfo.attach("client-wrong-address-320", {
      body: await publicPage.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.goto(`/companies/${fixture.companySlug}`);
    await waitForLandmark(card);
    await card
      .getByRole("button", { name: copy.remediation.review, exact: true })
      .click();
    const reviewDialog = await waitForLandmark(page.getByRole("dialog"));
    await expect(reviewDialog.getByText("wrong@example.test")).toHaveCount(0);
    await reviewDialog
      .getByRole("button", { name: copy.remediation.load, exact: true })
      .click();
    await expect(reviewDialog.getByText("wrong@example.test")).toBeVisible();
    await expect(
      reviewDialog.getByRole("button", {
        name: copy.remediation.resolve,
        exact: true,
      }),
    ).toBeDisabled();
    await testInfo.attach("client-remediation-review", {
      body: await reviewDialog.screenshot(),
      contentType: "image/png",
    });
    await expect(
      reviewDialog.getByText(copy.remediation.waiting),
    ).toBeVisible();
    await expireSyntheticClientMailboxAuthorization(fixture.email);
    await reviewDialog
      .getByRole("button", { name: copy.remediation.load, exact: true })
      .click();
    await expect(reviewDialog.getByText(copy.remediation.waiting)).toHaveCount(
      0,
    );
    await reviewDialog
      .getByRole("radio", { name: copy.remediation.removed, exact: true })
      .check();
    await reviewDialog
      .getByRole("button", { name: copy.remediation.resolve, exact: true })
      .click();
    await expect(reviewDialog).toBeHidden();
    await expect(
      card.getByRole("button", { name: copy.remediation.review, exact: true }),
    ).toHaveCount(0);
    await publicPage.reload();
    await expect(
      publicPage.getByRole("button", {
        name: publicCopy.connectAgain,
        exact: true,
      }),
    ).toBeVisible();
    await card.getByRole("button", { name: copy.revoke, exact: true }).click();
    await expect(
      card.getByText(copy.statuses.revoked, { exact: true }),
    ).toBeVisible();
    for (const url of [connectionUrl, adminUrl]) {
      await publicPage.goto(url);
      await expect(
        publicPage.getByText(publicCopy.unavailableTitle),
      ).toBeVisible();
      await expect(
        publicPage.getByRole("link", { name: publicCopy.connect }),
      ).toHaveCount(0);
    }
    await testInfo.attach("client-revoked-admin-320", {
      body: await publicPage.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    const video = publicPage.video();
    await publicPage.close();
    if (video !== null)
      await testInfo.attach("client-public-remediation-journey", {
        path: await video.path(),
        contentType: "video/webm",
      });
  } finally {
    await client.close();
  }
});

test("connects an existing email directly from a role without starting outreach", async ({
  page,
  browser,
  syntheticSession,
  baseURL,
}, testInfo) => {
  const fixture = await createClientMailboxFixture(
    syntheticSession.ids.memberId,
  );
  await page.goto(`/roles/${fixture.nextRoleId}/outreach`);
  const dialog = await openAddMailbox(page);
  await dialog
    .getByRole("button", { name: copy.options.connect, exact: true })
    .click();
  const { connectionUrl } = await fillInvitation(dialog, fixture.email);
  await testInfo.attach("client-role-invitation", {
    body: await dialog.screenshot(),
    contentType: "image/png",
  });
  const client = await browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
  });
  try {
    const publicPage = await client.newPage();
    await publicPage.goto(connectionUrl);
    await completeSyntheticConnection(publicPage, fixture.email);
    expect(await readSyntheticClientMailbox(fixture.email)).toMatchObject({
      status: "connected",
      role_id: fixture.nextRoleId,
      assignment_count: 1,
      effective_daily_cap: 75,
      warmup_enabled: false,
      launch_count: 0,
    });
  } finally {
    await client.close();
  }
  await page.reload();
  await waitForLandmark(page.getByRole("main"));
  await expect(
    page.getByText(sendingCopy.connectedInbox.description, { exact: true }),
  ).toBeVisible();
  const inbox = page
    .getByRole("listitem")
    .filter({ has: page.getByText(fixture.email, { exact: true }) })
    .filter({
      has: page.getByText(sendingCopy.connectedInbox.connectionLabel, {
        exact: true,
      }),
    });
  await expect(inbox.getByText(fixture.email, { exact: true })).toBeVisible();
  await expect(
    inbox.getByText(sendingCopy.connectedInbox.needsAttention, { exact: true }),
  ).toBeVisible();
  await expect(
    inbox.getByText(sendingCopy.connectedInbox.unavailable, { exact: true }),
  ).toBeVisible();
  await expect(
    inbox.getByText(sendingCopy.connectedInbox.notChecked, { exact: true }),
  ).toBeVisible();
  const sendingProgress = page.getByRole("list", {
    name: sendingCopy.progress.mailboxesLabel,
    exact: true,
  });
  await expect(
    sendingProgress.getByText(fixture.email, { exact: true }),
  ).toBeVisible();
  await expect(
    sendingProgress.getByText(sendingCopy.connectedInbox.unavailable, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(inbox.getByRole("progressbar")).toHaveCount(0);
  await expect(
    page.getByText(sendingCopy.progress.setupStates.not_started, {
      exact: false,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText(sendingCopy.leadTimeTitle, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(sendingCopy.launch.gates.noDomain, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel(sendingCopy.launch.gates.warmedInbox, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", {
      name: sendingCopy.launch.gates.connectedInbox,
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("region", { name: copy.title, exact: true }),
  ).toHaveCount(0);
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "client-role-no-domain-axe",
  });
  await testInfo.attach("client-role-connected-no-domain", {
    body: await inbox.screenshot(),
    contentType: "image/png",
  });
  await testInfo.attach("client-role-outreach-no-domain", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});
