import englishMessages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createClientLinkedInFixture,
  markClientLinkedInRejected,
  markClientLinkedInAwaitingVerification,
  readClientLinkedInFixture,
} from "./client-linkedin-fixture";
const copy = englishMessages.Product.Outreach.linkedinConnection;
for (const width of [1440, 320]) {
  test(`recovers a definite initial rejection through the same private LinkedIn link at ${width}px`, async ({
    browser,
    syntheticSession,
    baseURL,
  }, testInfo) => {
    const fixture = await createClientLinkedInFixture(
      syntheticSession.ids.memberId,
    );
    const client = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const page = await client.newPage();
      await page.goto(`/connect/linkedin/${fixture.token}`);
      const main = await waitForLandmark(page.getByRole("main"));
      await expect(main.getByText(copy.forgotPassword)).toBeVisible();
      await expect(main.getByLabel(copy.password)).toBeVisible();
      await expect(
        main.getByRole("link", { name: copy.openLinkedIn }),
      ).toHaveAttribute("rel", "noopener noreferrer");
      expect(await readClientLinkedInFixture(fixture.tokenHash)).toEqual({
        status: "pending",
        attempt_count: "0",
        account_count: "0",
        credential_columns: 0,
      });
      await markClientLinkedInRejected(fixture.tokenHash);
      await page.reload();
      await expect(main.getByText(copy.status.rejected)).toBeVisible();
      await expect(main.getByLabel(copy.password)).toBeVisible();
      await expect(main.getByLabel(copy.password)).toHaveValue("");
      await expect(
        main.getByRole("button", { name: copy.connect, exact: true }),
      ).toBeEnabled();
      expect(await readClientLinkedInFixture(fixture.tokenHash)).toEqual({
        status: "rejected",
        attempt_count: "1",
        account_count: "0",
        credential_columns: 0,
      });
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `linkedin-connection-retry-${width}-accessibility`,
      });
      await testInfo.attach(`linkedin-connection-retry-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await markClientLinkedInAwaitingVerification(fixture.tokenHash);
      await page.reload();
      await expect(main.getByText(copy.optionalPin)).toBeVisible();
      await expect(main.getByLabel(copy.pin)).toBeVisible();
      await expect(main.getByLabel(copy.password)).toHaveCount(0);
      expect(await readClientLinkedInFixture(fixture.tokenHash)).toEqual({
        status: "connecting",
        attempt_count: "2",
        account_count: "0",
        credential_columns: 0,
      });
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `linkedin-connection-${width}-accessibility`,
      });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await testInfo.attach(`linkedin-connection-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await client.close();
    }
  });
}
