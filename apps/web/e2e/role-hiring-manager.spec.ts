import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { roleOverview, waitForLandmark } from "./landmarks";
import {
  createStoredRoleFixture,
  readRoleHiringManagerEvidence,
} from "./roles-dashboard-fixture";

const properties = englishMessages.Product.Role.overview.properties;
const editHiringManager = properties.editProperty.replace(
  "{label}",
  properties.fields.hiringManager,
);

function hiringManagerRow(overview: Locator): Locator {
  return overview
    .getByText(properties.fields.hiringManager, { exact: true })
    .locator("xpath=ancestor::dl");
}

async function checkAtPhoneAndDesktop(
  page: Page,
  testInfo: TestInfo,
  state: string,
) {
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expectNoAccessibilityViolations({
      attachmentName: `role-hiring-manager-${state}-${width}-axe`,
      page,
      testInfo,
    });
    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const path = testInfo.outputPath(
      `role-hiring-manager-${state}-${width}.png`,
    );
    await page.screenshot({ animations: "disabled", path });
    await testInfo.attach(`role-hiring-manager-${state}-${width}`, {
      contentType: "image/png",
      path,
    });
  }
}

test("adds a hiring manager to a Role created without one and refuses a bad email first", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createStoredRoleFixture(syntheticSession.ids.memberId);

  await page.goto(`/roles/${fixture.roleId}`);
  const overview = await waitForLandmark(roleOverview(page));
  const row = hiringManagerRow(overview);
  await expect(row).toContainText(properties.notProvided);

  await row.getByRole("button", { name: editHiringManager }).click();
  const name = row.getByLabel(properties.hiringManagerName);
  const email = row.getByLabel(properties.hiringManagerEmail);
  await expect(name).toBeFocused();
  await name.fill("Sam Example");
  await email.fill("sam@@hiring-manager.example");
  await row.getByRole("button", { name: properties.saveProperty }).click();

  await expect(row.getByRole("alert")).toHaveText(
    properties.hiringManagerErrors.invalid_email,
  );
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  expect(
    (await readRoleHiringManagerEvidence(fixture.roleId)).auditChangedFields,
  ).toEqual([]);
  await checkAtPhoneAndDesktop(page, testInfo, "refused");

  await email.fill(" Sam.Example@Hiring-Manager.EXAMPLE ");
  await row.getByRole("button", { name: properties.saveProperty }).focus();
  await page.keyboard.press("Enter");

  await expect(row).toContainText(
    properties.hiringManagerValue
      .replace("{name}", "Sam Example")
      .replace("{email}", "sam.example@hiring-manager.example"),
  );
  await expect(row.getByLabel(properties.hiringManagerEmail)).toHaveCount(0);
  expect(await readRoleHiringManagerEvidence(fixture.roleId)).toEqual({
    auditChangedFields: [["hiringManagerName", "hiringManagerEmail"]],
    email: "sam.example@hiring-manager.example",
    name: "Sam Example",
  });
  await checkAtPhoneAndDesktop(page, testInfo, "saved");
});
