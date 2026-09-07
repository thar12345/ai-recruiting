import { type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";

const auth = englishMessages.Product.Auth;
const settings = englishMessages.Product.Settings;

/**
 * The Settings page's `main`, waited for through the page's own heading.
 *
 * The Members card is a `Card` -- a `div` carrying a `data-slot` and no
 * landmark role -- so the page has no named region to scope to and `main` is
 * the closest landmark. See `landmarks.ts` for why both halves are needed.
 */
async function settingsPage(page: Page): Promise<Locator> {
  await waitForLandmark(
    page.getByRole("heading", { exact: true, level: 1, name: settings.title }),
  );
  return workspaceMain(page);
}

async function addMember(page: Page, email: string): Promise<void> {
  await page
    .getByRole("textbox", { name: settings.members.form.email })
    .fill(email);
  await page
    .getByRole("button", { name: settings.members.form.submit })
    .click();
}

function removeMemberButton(page: Page, email: string) {
  return page.getByRole("button", {
    name: settings.members.removeLabel.replace("{email}", email),
  });
}

test("manages the authoritative allowlist with safe responsive states", async ({
  allowlistEmail,
  member,
  page,
}, testInfo) => {
  await page.goto("/settings");
  const settingsMain = await settingsPage(page);
  await expect(
    settingsMain.getByText(member.email, { exact: true }),
  ).toBeVisible();

  await addMember(page, "invalid");
  await expect(
    settingsMain.getByText(settings.members.feedback.invalidEmail, {
      exact: true,
    }),
  ).toBeVisible();

  await addMember(page, allowlistEmail.toUpperCase());
  await expect(
    settingsMain.getByText(settings.members.feedback.added, { exact: true }),
  ).toBeVisible();
  await expect(
    settingsMain.getByText(allowlistEmail, { exact: true }),
  ).toBeVisible();

  await addMember(page, allowlistEmail.toUpperCase());
  await expect(
    settingsMain.getByText(settings.members.feedback.alreadyActive, {
      exact: true,
    }),
  ).toBeVisible();

  await removeMemberButton(page, allowlistEmail).click();
  await expect(
    settingsMain.getByText(settings.members.feedback.revoked, { exact: true }),
  ).toBeVisible();
  await expect(
    settingsMain.getByText(settings.members.feedback.alreadyActive, {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    settingsMain.getByText(allowlistEmail, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: settings.members.form.email }),
  ).toBeFocused();

  await addMember(page, allowlistEmail);
  await expect(
    settingsMain.getByText(settings.members.feedback.reactivated, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    settingsMain.getByText(settings.members.feedback.revoked, { exact: true }),
  ).toHaveCount(0);
  await expect(removeMemberButton(page, allowlistEmail)).toBeVisible();

  const targetForm = removeMemberButton(page, allowlistEmail).locator(
    "xpath=ancestor::form",
  );
  await targetForm.locator('input[name="lockVersion"]').evaluate((input) => {
    if (!(input instanceof HTMLInputElement)) throw new Error("invalid input");
    input.value = "0";
  });
  await removeMemberButton(page, allowlistEmail).click();
  await expect(
    settingsMain.getByText(settings.members.feedback.conflict, { exact: true }),
  ).toBeVisible();
  await expect(
    settingsMain.getByText(settings.members.feedback.reactivated, {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(removeMemberButton(page, allowlistEmail)).toBeVisible();
  await expect(removeMemberButton(page, allowlistEmail)).toBeFocused();

  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  await expect(removeMemberButton(page, allowlistEmail)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expectNoAccessibilityViolations({
    attachmentName: "settings-allowlist-mobile-axe-results",
    page,
    testInfo,
  });

  await removeMemberButton(page, allowlistEmail).click();
  await expect(
    settingsMain.getByText(settings.members.feedback.revoked, { exact: true }),
  ).toBeVisible();
  await expect(
    settingsMain.getByText(allowlistEmail, { exact: true }),
  ).toHaveCount(0);
});

test("prevents removal of the final active Member", async ({
  member,
  page,
}) => {
  await page.goto("/settings");
  const settingsMain = await settingsPage(page);

  await removeMemberButton(page, member.email).click();

  await expect(page).toHaveURL("/settings");
  await expect(
    settingsMain.getByText(settings.members.feedback.lastActive, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(removeMemberButton(page, member.email)).toBeVisible();
  await expect(removeMemberButton(page, member.email)).toBeFocused();
});

test("denies a current session immediately after self-revocation", async ({
  allowlistEmail,
  member,
  page,
}) => {
  await page.goto("/settings");
  await addMember(page, allowlistEmail);
  await expect(removeMemberButton(page, allowlistEmail)).toBeVisible();

  await removeMemberButton(page, member.email).click();

  await expect(page).toHaveURL("/not-authorized");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: auth.notAuthorized.title,
      exact: true,
    }),
  ).toBeVisible();
  await page.goto("/roles");
  await expect(page).toHaveURL("/not-authorized");
});
