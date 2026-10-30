import { createTranslator } from "next-intl";
import englishMessages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { outreachTab, waitForLandmark } from "./landmarks";
import {
  createOutreachFixture,
  countSetupIntents,
  readOrderedForwardingDomain,
} from "./outreach-fixture";

const copy = englishMessages.Product.Outreach.sending;
const message = createTranslator({ locale: "en", messages: copy });

test.use({ video: "on" });

test.describe("ordered domain website forwarding", () => {
  test("orders a domain with company website forwarding", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fixture = await createOutreachFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      { companyPrimaryDomain: "client.example.test" },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await waitForLandmark(outreachTab(page));
    await page.getByRole("button", { name: copy.order.trigger }).click();
    const dialog = page.getByRole("dialog");
    const forwarding = dialog.getByLabel(copy.order.fields.forwardingDomain, {
      exact: true,
    });
    await expect(forwarding).toHaveValue("client.example.test");
    await testInfo.attach("forwarding-company-default", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await forwarding.fill("https://jobs.example.test/careers");
    await dialog
      .getByLabel(copy.order.fields.localPartLabel, { exact: true })
      .fill("jamie");
    await expect(forwarding).toHaveValue("https://jobs.example.test/careers");
    await dialog
      .getByLabel(copy.order.fields.firstName, { exact: true })
      .fill("Jamie");
    await dialog
      .getByLabel(copy.order.fields.lastName, { exact: true })
      .fill("Example");
    await dialog
      .getByLabel(copy.order.fields.titleLabel, { exact: true })
      .fill("Founder");
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await expectNoAccessibilityViolations({
        attachmentName: `forwarding-order-${width}-axe`,
        page,
        testInfo,
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await testInfo.attach(`forwarding-order-${width}`, {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
    }
    await page.setViewportSize({ width: 1280, height: 1000 });
    await dialog.getByRole("button", { name: copy.order.confirm }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText(
        message("forwardingDescription", {
          domain: "https://jobs.example.test/careers",
        }),
        { exact: true },
      ),
    ).toBeVisible();
    expect(await readOrderedForwardingDomain(fixture.roleId)).toBe(
      "https://jobs.example.test/careers",
    );
    expect(await countSetupIntents(fixture.companyId)).toBe(1);
    await page.reload();
    await waitForLandmark(outreachTab(page));
    await expect(
      page.getByText(
        message("forwardingDescription", {
          domain: "https://jobs.example.test/careers",
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await testInfo.attach("forwarding-order-recorded", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  });
});

test("requires a valid forwarding website when the company has no domain", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createOutreachFixture(
    "no_domain",
    syntheticSession.ids.memberId,
  );
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  await waitForLandmark(outreachTab(page));
  await page.getByRole("button", { name: copy.order.trigger }).click();
  const dialog = page.getByRole("dialog");
  const forwarding = dialog.getByLabel(copy.order.fields.forwardingDomain, {
    exact: true,
  });
  const confirm = dialog.getByRole("button", { name: copy.order.confirm });
  await expect(forwarding).toHaveValue("");
  await dialog
    .getByLabel(copy.order.fields.localPartLabel, { exact: true })
    .fill("jamie");
  await dialog
    .getByLabel(copy.order.fields.firstName, { exact: true })
    .fill("Jamie");
  await dialog
    .getByLabel(copy.order.fields.lastName, { exact: true })
    .fill("Example");
  await dialog
    .getByLabel(copy.order.fields.titleLabel, { exact: true })
    .fill("Founder");
  await expect(confirm).toBeDisabled();
  await forwarding.fill("ftp://client.example.test/careers");
  await forwarding.press("Tab");
  await expect(forwarding).toHaveAttribute("aria-invalid", "true");
  await expect(
    dialog.getByText(copy.order.fields.forwardingInvalid),
  ).toBeVisible();
  await expect(confirm).toBeDisabled();
  await testInfo.attach("invalid-forwarding-destination", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await forwarding.fill(
    await dialog
      .getByLabel(copy.order.fields.domain, { exact: true })
      .inputValue(),
  );
  await forwarding.press("Tab");
  await expect(
    dialog.getByText(copy.order.fields.forwardingSelf),
  ).toBeVisible();
  await expect(confirm).toBeDisabled();
  expect(await countSetupIntents(fixture.companyId)).toBe(0);
  await forwarding.fill("client.example.test");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(await readOrderedForwardingDomain(fixture.roleId)).toBe(
    "client.example.test",
  );
});
