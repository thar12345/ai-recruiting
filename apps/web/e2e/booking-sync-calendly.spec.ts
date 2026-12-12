import type { Page, Request as PlaywrightRequest } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  connectSyntheticCalcom,
  createBookingSyncFixture,
  failSyntheticCalendlySetup,
  readSyntheticCalendlyState,
} from "./booking-sync-fixture";

const card = englishMessages.Product.Company.bookingSync;
const publicCopy = englishMessages.Product.BookingConnection;
const providerNames = englishMessages.Product.BookingSync.providers;

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
    template,
  );
const calendly = { provider: providerNames.calendly };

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
  return sharedUrl.replace("/connect/calcom/", "/connect/calendar/");
}

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const width of [1440, 375]) {
  test(`a hiring manager signs in with Calendly through a private link at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createBookingSyncFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    const connectionUrl = await createLink(
      page,
      fixture.companySlug,
      fixture.email,
    );
    const token = connectionUrl.split("/").at(-1) ?? "";

    const outsider = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    // Calendly is never contacted: the consent navigation is answered here
    // and any other Calendly request is refused.
    const consentRequests: PlaywrightRequest[] = [];
    await outsider.route(/^https:\/\/[^/]*calendly\.com\//u, async (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin === "https://auth.calendly.com" &&
        url.pathname === "/oauth/authorize"
      ) {
        consentRequests.push(route.request());
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<!doctype html><title>Calendly consent stand-in</title>",
        });
        return;
      }
      await route.abort();
    });
    try {
      const hm = await outsider.newPage();
      await hm.goto(connectionUrl);
      await expect(hm.getByRole("heading", { level: 1 })).toHaveText(
        publicCopy.title,
      );
      await expect(
        hm.getByRole("heading", { level: 2, name: providerNames.calcom }),
      ).toBeVisible();
      const option = hm.locator("section").filter({
        has: hm.getByRole("heading", {
          level: 2,
          name: providerNames.calendly,
        }),
      });
      const connect = option.getByRole("button", {
        name: fill(publicCopy.connectOAuth, calendly),
      });
      await expect(connect).toBeVisible();
      // Calendly connects by sign-in alone: the only key field is cal.com's.
      await expect(option.locator('input[name="apiKey"]')).toHaveCount(0);
      await expect(hm.getByLabel(publicCopy.calcom.apiKeyLabel)).toHaveCount(1);
      await expect(hm.getByText(publicCopy.calendly.privacyRead)).toBeVisible();
      await expect(
        hm.getByText(publicCopy.calendly.privacyWebhook),
      ).toBeVisible();
      // Nothing is live, so every configured provider is offered and no
      // reconnect note shows.
      await expect(hm.getByRole("main").getByRole("note")).toHaveCount(0);
      await expect(
        hm.getByRole("button", {
          name: fill(publicCopy.connectOAuth, calendly),
        }),
      ).toBeEnabled();
      await expect(
        hm.getByRole("button", { name: publicCopy.calcom.submitApiKey }),
      ).toBeEnabled();
      await expectNoSidewaysScroll(hm);
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `booking-sync-calendly-offer-axe-${width}`,
      });
      await testInfo.attach(`booking-sync-calendly-offer-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      // Keyboard operation: the button takes focus and Enter submits it.
      await connect.focus();
      await expect(connect).toBeFocused();
      await Promise.all([
        hm.waitForURL(/^https:\/\/auth\.calendly\.com\/oauth\/authorize\?/u),
        hm.keyboard.press("Enter"),
      ]);
      expect(consentRequests).toHaveLength(1);
      const consent = new URL(consentRequests[0]?.url() ?? "");
      const state = consent.searchParams.get("state") ?? "";
      expect(Object.fromEntries(consent.searchParams)).toEqual({
        client_id: "synthetic-calendly-client",
        response_type: "code",
        redirect_uri: new URL(
          "/connect/calendly/callback",
          connectionUrl,
        ).toString(),
        code_challenge_method: "S256",
        code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u),
        state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u),
        scope: "scheduled_events:read webhooks:read webhooks:write users:read",
      });
      expect(consent.href).not.toContain(token);
      await expect(readSyntheticCalendlyState(state)).resolves.toEqual({
        provider: "calendly",
        consumed: false,
        envelope_only: true,
      });
      // The link token rides only to Calendly's callback, never wider.
      const cookies = await outsider.cookies();
      expect(cookies.filter((cookie) => cookie.value === token)).toMatchObject([
        {
          name: "provena_calendly_connect",
          path: "/connect/calendly/callback",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      // Calendly's redirect back, as its consent screen would send it.
      const callback = await hm.request.get(
        `/connect/calendly/callback?code=synthetic-calendly-code&state=${state}`,
        { maxRedirects: 0 },
      );
      expect(callback.status()).toBe(303);
      // The callback redirects on the configured app origin, which the
      // browser may reach under another host name.
      expect(new URL(callback.headers().location ?? "").pathname).toBe(
        new URL(connectionUrl).pathname,
      );
      expect(callback.headers()["cache-control"]).toContain("no-store");
      expect(callback.headers()["referrer-policy"]).toBe("no-referrer");
      expect(callback.headers()["x-robots-tag"]).toContain("noindex");
      await expect(readSyntheticCalendlyState(state)).resolves.toMatchObject({
        consumed: true,
      });

      await hm.goto(connectionUrl);
      await expect(
        hm
          .getByRole("main")
          .getByRole("status")
          .getByText(fill(publicCopy.pendingTitle, calendly)),
      ).toBeVisible();

      await failSyntheticCalendlySetup(fixture.email, "calendly_scope_missing");
      const failure = hm.getByRole("main").getByRole("alert");
      await expect(failure).toContainText(
        fill(publicCopy.failedTitle, calendly),
        { timeout: 15_000 },
      );
      await expect(failure).toContainText(publicCopy.calendly.scopeMissing);
      await expect(failure).not.toContainText(
        fill(publicCopy.failedDescription, calendly),
      );
      // A failed first attempt leaves nothing live, so both tools are offered
      // again.
      await expect(connect).toBeEnabled();
      await expect(hm.getByLabel(publicCopy.calcom.apiKeyLabel)).toBeVisible();
      await expectNoSidewaysScroll(hm);
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `booking-sync-calendly-scope-missing-axe-${width}`,
      });
      await testInfo.attach(`booking-sync-calendly-scope-missing-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await outsider.close();
    }
  });

  test(`a hiring manager with cal.com live is offered only a cal.com reconnect at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createBookingSyncFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    const connectionUrl = await createLink(
      page,
      fixture.companySlug,
      fixture.email,
    );
    await connectSyntheticCalcom(fixture, syntheticSession.ids.memberId);

    const outsider = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const hm = await outsider.newPage();
      await hm.goto(connectionUrl);
      const calcom = { provider: providerNames.calcom };
      const main = hm.getByRole("main");
      const note = main.getByRole("note");
      await expect(note).toContainText(
        fill(publicCopy.liveProvider.title, calcom),
      );
      await expect(note).toContainText(
        fill(publicCopy.liveProvider.description, calcom),
      );
      await expect(main.getByRole("alert")).toHaveCount(0);
      // cal.com can be reconnected with a new key; Calendly is not offered
      // while cal.com is live.
      await expect(
        main.getByRole("button", { name: publicCopy.calcom.reconnectApiKey }),
      ).toBeEnabled();
      await expect(
        main.getByRole("heading", { level: 2, name: providerNames.calendly }),
      ).toHaveCount(0);
      await expect(
        main.getByRole("button", {
          name: fill(publicCopy.connectOAuth, calendly),
        }),
      ).toHaveCount(0);
      await expect(hm.getByText(publicCopy.calendly.privacyRead)).toHaveCount(
        0,
      );
      await expectNoSidewaysScroll(hm);
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `booking-sync-calcom-live-axe-${width}`,
      });
      await testInfo.attach(`booking-sync-calcom-live-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await outsider.close();
    }
  });
}
