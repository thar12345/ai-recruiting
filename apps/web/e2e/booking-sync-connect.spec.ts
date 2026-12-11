import type { Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  connectSyntheticCalendly,
  createBookingSyncFixture,
  readSyntheticCalcom,
  settleSyntheticCalcom,
} from "./booking-sync-fixture";
import { workspaceMain } from "./landmarks";

const card = englishMessages.Product.Company.bookingSync;
const publicCopy = englishMessages.Product.BookingConnection;
const providerNames = englishMessages.Product.BookingSync.providers;
const toolNames = englishMessages.Product.BookingSync.linkTools;

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
    template,
  );
const calcom = { provider: providerNames.calcom };

test.use({ video: { mode: "on", size: { width: 1440, height: 1000 } } });

/** Creates a private link from the Company card and returns its URL. */
async function createLink(page: Page, companySlug: string, email: string) {
  await page.goto(`/companies/${companySlug}`);
  // A streamed reload briefly holds a hidden copy of the card.
  const row = page
    .locator(`[data-booking-manager="${email}"]`)
    .filter({ visible: true });
  await expect(row.getByText(card.status.none, { exact: true })).toBeVisible();
  await row.getByRole("button", { name: card.createLink, exact: true }).click();
  const link = row.getByLabel(card.linkLabel.replace("{email}", email));
  await expect(link).toBeVisible();
  // The shared link stays on the cal.com path, which redirects to the page.
  const sharedUrl = await link.inputValue();
  expect(sharedUrl).toMatch(/\/connect\/calcom\/[A-Za-z0-9_-]{43}$/u);
  const connectionUrl = sharedUrl.replace(
    "/connect/calcom/",
    "/connect/calendar/",
  );
  await expect(
    row.getByText(card.status.invited, { exact: true }),
  ).toBeVisible();
  return { row, connectionUrl };
}

for (const width of [1440, 320]) {
  test(`a hiring manager connects cal.com through a private link at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createBookingSyncFixture(
      syntheticSession.ids.memberId,
      { calendlyLink: true },
    );
    await page.setViewportSize({ width, height: 1000 });
    const { row, connectionUrl } = await createLink(
      page,
      fixture.companySlug,
      fixture.email,
    );
    const linkTool = fill(card.roleLink, {
      title: fixture.roleTitle,
      tool: toolNames.calendly,
    });
    const mismatch = fill(card.linkToolMismatch, {
      title: fixture.roleTitle,
      tool: toolNames.calendly,
      provider: providerNames.calcom,
    });
    await expect(row.getByText(linkTool)).toBeVisible();
    await expect(row.getByText(mismatch)).toHaveCount(0);
    await testInfo.attach(`booking-sync-card-${width}`, {
      body: await workspaceMain(page)
        .locator("[data-booking-sync-card]")
        .screenshot(),
      contentType: "image/png",
    });

    const outsider = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const hm = await outsider.newPage();
      // Links sent before the page moved still land on the calendar page.
      const legacyUrl = connectionUrl.replace(
        "/connect/calendar/",
        "/connect/calcom/",
      );
      const legacy = await hm.request.get(legacyUrl, { maxRedirects: 0 });
      expect(legacy.status()).toBe(307);
      expect(legacy.headers().location).toBe(new URL(connectionUrl).pathname);
      expect(legacy.headers()["referrer-policy"]).toBe("no-referrer");
      expect(legacy.headers()["cache-control"]).toContain("no-store");
      expect(legacy.headers()["x-robots-tag"]).toContain("noindex");

      const response = await hm.goto(legacyUrl);
      expect(hm.url()).toBe(connectionUrl);
      expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
      expect(response?.headers()["cache-control"]).toContain("no-store");
      await expect(hm.getByRole("heading", { level: 1 })).toHaveText(
        publicCopy.title,
      );
      await expect(
        hm.getByRole("heading", { level: 2, name: providerNames.calcom }),
      ).toBeVisible();
      await expect(hm.getByText(fixture.email)).toBeVisible();
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `booking-sync-connect-axe-${width}`,
      });
      await hm.getByLabel(publicCopy.calcom.apiKeyLabel).fill("not-a-key");
      await hm
        .getByRole("button", { name: publicCopy.calcom.submitApiKey })
        .click();
      await expect(hm.getByText(publicCopy.calcom.apiKeyInvalid)).toBeVisible();
      await hm
        .getByLabel(publicCopy.calcom.apiKeyLabel)
        .fill("cal_live_syntheticfixturekey0001");
      await hm
        .getByRole("button", { name: publicCopy.calcom.submitApiKey })
        .click();
      await expect(
        hm.getByText(fill(publicCopy.pendingTitle, calcom)),
      ).toBeVisible();
      await testInfo.attach(`booking-sync-connecting-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      await settleSyntheticCalcom(fixture.email, "connected");
      await expect(
        hm.getByText(fill(publicCopy.completeTitle, calcom)),
      ).toBeVisible({ timeout: 15_000 });
      await expect(hm.getByText(publicCopy.calcom.revokeHelp)).toBeVisible();
      await testInfo.attach(`booking-sync-connected-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expect(readSyntheticCalcom(fixture.email)).resolves.toMatchObject({
        status: "connected",
        envelope_only: true,
      });

      await page.reload();
      await expect(
        row.getByText(card.status.connected, { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByText(fill(card.connectionProvider, calcom)),
      ).toBeVisible();
      // The Role's Calendly link books meetings a cal.com connection never
      // sees, and the card says so in words.
      await expect(row.getByText(mismatch)).toBeVisible();
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `booking-sync-card-mismatch-axe-${width}`,
      });
      await testInfo.attach(`booking-sync-card-mismatch-${width}`, {
        body: await workspaceMain(page)
          .locator("[data-booking-sync-card]")
          .screenshot(),
        contentType: "image/png",
      });
      await row
        .getByRole("button", { name: card.disconnect, exact: true })
        .click();
      await expect(
        row.getByText(card.status.disconnected, { exact: true }),
      ).toBeVisible();
      await expect(row.getByText(mismatch)).toHaveCount(0);
      await expect(readSyntheticCalcom(fixture.email)).resolves.toMatchObject({
        status: "disconnected",
        work: "pending",
      });
      await settleSyntheticCalcom(fixture.email, "torn_down");

      await hm.reload();
      await expect(hm.getByText(publicCopy.unavailableTitle)).toBeVisible();
    } finally {
      await outsider.close();
    }
  });

  test(`a hiring manager with Calendly live is offered only a Calendly reconnect at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createBookingSyncFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    const { connectionUrl } = await createLink(
      page,
      fixture.companySlug,
      fixture.email,
    );
    await connectSyntheticCalendly(fixture, syntheticSession.ids.memberId);

    const outsider = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const hm = await outsider.newPage();
      await hm.goto(connectionUrl);
      const calendly = { provider: providerNames.calendly };
      const note = hm.getByRole("main").getByRole("note");
      await expect(note).toContainText(
        fill(publicCopy.liveProvider.title, calendly),
      );
      await expect(note).toContainText(
        fill(publicCopy.liveProvider.description, calendly),
      );
      await expect(hm.getByRole("main").getByRole("alert")).toHaveCount(0);
      // Calendly can be reconnected; cal.com is not offered while it is live.
      await expect(
        hm.getByRole("button", { name: fill(publicCopy.reconnect, calendly) }),
      ).toBeEnabled();
      await expect(
        hm.getByRole("heading", { level: 2, name: providerNames.calcom }),
      ).toHaveCount(0);
      await expect(hm.getByLabel(publicCopy.calcom.apiKeyLabel)).toHaveCount(0);
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `booking-sync-other-provider-axe-${width}`,
      });
      await testInfo.attach(`booking-sync-other-provider-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await outsider.close();
    }

    await page.reload();
    const row = page
      .locator(`[data-booking-manager="${fixture.email}"]`)
      .filter({ visible: true });
    await expect(
      row.getByText(card.status.connected, { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(
        fill(card.connectionProvider, { provider: providerNames.calendly }),
      ),
    ).toBeVisible();
  });
}
