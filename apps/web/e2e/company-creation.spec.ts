import { randomUUID } from "node:crypto";
import englishMessages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import { expectNoAccessibilityViolations } from "./accessibility";
import { readCompanyPreparation } from "./company-creation-fixture";
import { settleLatestCompanyBrainJob } from "./company-brain-harness-client";
const copy = englishMessages.Product.Companies;
for (const width of [1440, 320]) {
  test(`prepares a Company Brain without a Role at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/companies");
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: copy.title, exact: true }),
    );
    await page
      .getByRole("button", { name: copy.create.trigger, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: copy.create.title,
      exact: true,
    });
    const name = `000 Preparation ${randomUUID().slice(0, 8)}`;
    await dialog.getByLabel(copy.create.name, { exact: true }).fill(name);
    await dialog
      .getByLabel(copy.create.domain, { exact: true })
      .fill("startup.example");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "new company dialog",
    });
    await testInfo.attach(`new-company-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { name: copy.create.submit, exact: true })
      .click();
    await expect(page).toHaveURL(/\/companies\/000-preparation-[a-z0-9-]+$/u);
    const slug = new URL(page.url()).pathname.split("/").at(-1);
    if (slug === undefined) throw new Error("Synthetic Company URL missing.");
    await waitForLandmark(
      page.getByRole("heading", {
        level: 1,
        name: `${name} ${englishMessages.Product.Company.status.active}`,
        exact: true,
      }),
    );
    expect(await readCompanyPreparation(slug)).toMatchObject({
      roleCount: 0,
      jobCount: 1,
      brainCount: 1,
      trainingUse: "denied",
      primaryDomain: "startup.example",
    });
    expect(await settleLatestCompanyBrainJob(slug, "full")).toMatchObject({
      outcome: "completed",
      providerRequestCount: 1,
    });
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", {
        level: 1,
        name: `${name} ${englishMessages.Product.Company.status.active}`,
        exact: true,
      }),
    );
    expect((await readCompanyPreparation(slug)).versionCount).toBe(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "prepared Company",
    });
    await page.goto("/companies");
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: copy.title, exact: true }),
    );
    await expect(
      (await workspaceMain(page)).getByRole("link", { name, exact: true }),
    ).toBeVisible();
  });
}
