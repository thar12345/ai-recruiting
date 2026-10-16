import { expect } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createCompanyDomainFixture,
  readCompanyDomainInboxes,
} from "./company-domain-fixture";
import { countMailboxIntents, countSetupIntents } from "./outreach-fixture";

const copy = englishMessages.Product.Outreach.sending;

test("two roles reuse one company domain and retain exclusive inboxes", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createCompanyDomainFixture(
    syntheticSession.ids.memberId,
  );
  const before = await readCompanyDomainInboxes(fixture.companyId);
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  await page.getByRole("button", { name: copy.order.trigger }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await testInfo.attach("new-domain-order", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await dialog.getByRole("tab", { name: copy.reuse.existingDomain }).click();
  await expect(
    dialog.getByRole("combobox", { name: copy.reuse.domainLabel }),
  ).toContainText(fixture.domainName);
  await dialog
    .getByLabel(copy.order.fields.localPartLabel, { exact: true })
    .fill("alex");
  await dialog
    .getByLabel(copy.order.fields.firstName, { exact: true })
    .fill("Jamie");
  await dialog
    .getByLabel(copy.order.fields.lastName, { exact: true })
    .fill("Example");
  await dialog
    .getByLabel(copy.order.fields.titleLabel, { exact: true })
    .fill("Founder");
  await expect(dialog.getByText(copy.reuse.addressTaken)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: copy.reuse.confirm }),
  ).toBeDisabled();
  await testInfo.attach("existing-inbox-reserved", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await dialog
    .getByLabel(copy.order.fields.localPartLabel, { exact: true })
    .fill("jamie");
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAccessibilityViolations({
      attachmentName: `shared-company-domain-${width}-axe`,
      page,
      testInfo,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await testInfo.attach(`shared-company-domain-${width}`, {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }
  await dialog.getByRole("button", { name: copy.reuse.confirm }).click();
  await expect(dialog).toHaveCount(0);
  const after = await readCompanyDomainInboxes(fixture.companyId);
  expect(after.filter((row) => row.role_id === fixture.sourceRoleId)).toEqual(
    before,
  );
  expect(after.filter((row) => row.role_id === fixture.roleId)).toEqual([
    {
      role_id: fixture.roleId,
      email: `jamie@${fixture.domainName}`,
      company_sending_domain_id: before[0]?.company_sending_domain_id,
      warmup_status: "not_started",
      warmup_started_at: null,
    },
  ]);
  expect(await countSetupIntents(fixture.companyId)).toBe(1);
  expect(await countMailboxIntents(fixture.companyId)).toBe(1);
});
