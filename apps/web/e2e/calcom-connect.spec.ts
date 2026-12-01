import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createCalcomFixture,
  readSyntheticCalcom,
  settleSyntheticCalcom,
} from "./calcom-fixture";
import { workspaceMain } from "./landmarks";

const card = englishMessages.Product.Company.calcom;
const publicCopy = englishMessages.Product.CalcomConnection;

test.use({ video: { mode: "on", size: { width: 1440, height: 1000 } } });

for (const width of [1440, 320]) {
  test(`a hiring manager connects cal.com through a private link at ${width}px`, async ({
    page,
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createCalcomFixture(syntheticSession.ids.memberId);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/companies/${fixture.companySlug}`);
    // A streamed reload briefly holds a hidden copy of the card.
    const row = page
      .locator(`[data-calcom-manager="${fixture.email}"]`)
      .filter({ visible: true });
    await expect(row.getByText(card.status.none)).toBeVisible();
    await row
      .getByRole("button", { name: card.createLink, exact: true })
      .click();
    const link = row.getByLabel(
      card.linkLabel.replace("{email}", fixture.email),
    );
    await expect(link).toBeVisible();
    const connectionUrl = await link.inputValue();
    expect(connectionUrl).toMatch(/\/connect\/calcom\/[A-Za-z0-9_-]{43}$/u);
    await expect(row.getByText(card.status.invited)).toBeVisible();
    await testInfo.attach(`calcom-card-${width}`, {
      body: await workspaceMain(page)
        .locator("[data-calcom-card]")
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
      const response = await hm.goto(connectionUrl);
      expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
      expect(response?.headers()["cache-control"]).toContain("no-store");
      await expect(hm.getByRole("heading", { level: 1 })).toHaveText(
        publicCopy.title,
      );
      await expect(hm.getByText(fixture.email)).toBeVisible();
      await expectNoAccessibilityViolations({
        page: hm,
        testInfo,
        attachmentName: `calcom-connect-axe-${width}`,
      });
      await hm.getByLabel(publicCopy.apiKeyLabel).fill("not-a-key");
      await hm.getByRole("button", { name: publicCopy.submitApiKey }).click();
      await expect(hm.getByText(publicCopy.apiKeyInvalid)).toBeVisible();
      await hm
        .getByLabel(publicCopy.apiKeyLabel)
        .fill("cal_live_syntheticfixturekey0001");
      await hm.getByRole("button", { name: publicCopy.submitApiKey }).click();
      await expect(hm.getByText(publicCopy.pendingTitle)).toBeVisible();
      await testInfo.attach(`calcom-connecting-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      await settleSyntheticCalcom(fixture.email, "connected");
      await expect(hm.getByText(publicCopy.completeTitle)).toBeVisible({
        timeout: 15_000,
      });
      await expect(hm.getByText(publicCopy.revokeHelp)).toBeVisible();
      await testInfo.attach(`calcom-connected-${width}`, {
        body: await hm.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await expect(readSyntheticCalcom(fixture.email)).resolves.toMatchObject({
        status: "connected",
        envelope_only: true,
      });

      await page.reload();
      await expect(row.getByText(card.status.connected)).toBeVisible();
      await row
        .getByRole("button", { name: card.disconnect, exact: true })
        .click();
      await expect(row.getByText(card.status.disconnected)).toBeVisible();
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
}
