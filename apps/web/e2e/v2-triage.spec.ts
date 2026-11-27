import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const triage = englishMessages.V2.Triage;
const held = triage.held;
const shell = englishMessages.V2.Shell;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function row(page: Page, name: string) {
  return page.getByRole("button", { name: new RegExp(name, "u") });
}

function triageNav(page: Page) {
  return page.getByRole("link", { name: /^Triage/u });
}

async function openTriage(page: Page, query = "") {
  const response = await page.goto(`/v2/triage${query}`);

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: triage.title }),
  ).toBeVisible();
}

test.describe("v2 triage on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 triage opens on the held replies with Priya selected", async ({
    page,
  }) => {
    await openTriage(page);

    await expect(page).toHaveTitle(triage.documentTitle);
    await expect(
      page.getByRole("button", { name: "Held for you 2" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: "Answered by AI 5" }),
    ).toBeVisible();
    await expect(row(page, "Priya Raman")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      page.getByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: held.sendDraft }),
    ).toBeVisible();
    await expect(triageNav(page)).toHaveAccessibleName(
      "Triage, 2 held replies",
    );
  });

  test("v2 triage opens on the answered replies from the address", async ({
    page,
  }) => {
    await openTriage(page, "?view=answered");

    await expect(
      page.getByRole("button", { name: "Answered by AI 5" }),
    ).toHaveAttribute("aria-pressed", "true");

    await openTriage(page, "?view=nonsense");
    await expect(
      page.getByRole("button", { name: "Held for you 2" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 triage sends the draft, updates the sidebar badge and lists Priya as answered by you", async ({
    page,
  }) => {
    await openTriage(page);

    await page.getByRole("button", { name: held.sendDraft }).click();
    await expect(
      page.getByRole("button", { name: held.sending }),
    ).toHaveAttribute("aria-disabled", "true");

    const note = page.getByRole("status").filter({ hasText: "Reply sent" });
    await expect(note).toContainText("Reply sent to Priya.");
    await expect(note).toBeFocused();
    await expect(triageNav(page)).toHaveAccessibleName("Triage, 1 held reply");
    await expect(
      page.getByRole("button", { name: "Held for you 1" }),
    ).toBeVisible();
    await expect(row(page, "Daniel Reyes")).toHaveAttribute(
      "aria-current",
      "true",
    );

    await page.getByRole("button", { name: "Answered by AI 6" }).click();
    await expect(row(page, "Priya Raman")).toContainText("Answered by you");
    await expect(page.getByText(triage.thread.readOnlyYou)).toBeVisible();
  });

  test("v2 triage shows an answered thread with its used facts and no send buttons", async ({
    page,
  }) => {
    await openTriage(page, "?view=answered");

    await expect(page.getByText("Role Brain · Salary band")).toBeVisible();
    for (const name of [held.sendDraft, held.writeOwn, held.askClient]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }

    await row(page, "Marcus Hill").click();
    await expect(page.getByText(/Added to do-not-contact\.$/u)).toBeVisible();
  });

  test("v2 triage rejects an empty own reply and keeps a failed one held", async ({
    page,
  }) => {
    await openTriage(page);

    await page.getByRole("button", { name: held.writeOwn }).click();
    const field = page.getByRole("textbox", { name: held.ownLabel });
    await expect(field).toBeFocused();

    await page.getByRole("button", { name: held.send }).click();
    await expect(page.getByText(held.ownRequired)).toBeVisible();
    await expect(field).toBeFocused();

    await field.fill("fail");
    await page.getByRole("button", { name: held.send }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: held.sendFailed }),
    ).toBeVisible();
    await expect(triageNav(page)).toHaveAccessibleName(
      "Triage, 2 held replies",
    );

    await page.getByRole("button", { name: held.cancel }).click();
    await expect(
      page.getByRole("button", { name: held.writeOwn }),
    ).toBeFocused();
  });

  test("v2 triage asks the client in Slack and keeps the reply held", async ({
    page,
  }) => {
    await openTriage(page);

    await page.getByRole("button", { name: held.askClient }).click();

    await expect(
      page.getByRole("status").filter({ hasText: "Asked the client in Slack" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: held.asked })).toBeFocused();
    await expect(triageNav(page)).toHaveAccessibleName(
      "Triage, 2 held replies",
    );
  });

  test("v2 triage moves the label press", async ({ page }) => {
    await openTriage(page);
    const group = page.getByRole("group", { name: triage.labels.group });

    await group.getByRole("button", { name: "Other" }).click();

    await expect(group.getByRole("button", { name: "Other" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      group.getByRole("button", { name: "Interested", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText(triage.labels.setByYou)).toBeVisible();
  });

  test("v2 triage opens a company with nothing held and a company with no roles", async ({
    page,
  }) => {
    await openTriage(page, "?company=lumen");
    await expect(page.getByText(triage.empty.heldFocus)).toBeVisible();

    await openTriage(page, "?company=harbor");
    await expect(page.getByText(triage.empty.heldFocus)).toBeVisible();
    await page.getByRole("button", { name: "Answered by AI 0" }).click();
    await expect(page.getByText(triage.empty.answered)).toBeVisible();

    await openTriage(page, "?company=northwind");
    await expect(
      page.getByRole("button", { name: "Held for you 1" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Answered by AI 2" }),
    ).toBeVisible();
  });

  test("v2 triage selects a reply with the keyboard", async ({ page }) => {
    await openTriage(page);
    const daniel = row(page, "Daniel Reyes");

    await daniel.focus();
    await page.keyboard.press("Enter");

    await expect(daniel).toHaveAttribute("aria-current", "true");
    await expect(
      page.getByRole("heading", { level: 2, name: "Daniel Reyes" }),
    ).toBeVisible();
  });

  test("v2 triage keeps the Triage link in the shell", async ({ page }) => {
    await openTriage(page);

    await expect(
      page.getByRole("navigation", { name: shell.navLabel }),
    ).toBeVisible();
    await expect(triageNav(page)).toHaveAttribute("aria-current", "page");
  });
});

test.describe("v2 triage on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 triage stacks the thread below the list without sideways scroll", async ({
    page,
  }) => {
    await openTriage(page);

    const list = await page
      .getByRole("list", { name: triage.list.heldLabel })
      .boundingBox();
    const thread = await page
      .getByRole("heading", { level: 2, name: "Priya Raman" })
      .boundingBox();

    expect(thread?.y ?? 0).toBeGreaterThan(
      (list?.y ?? 0) + (list?.height ?? 0),
    );
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 triage at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 triage has no axe violations before and after a send at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openTriage(page);
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-triage-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-triage-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await page.getByRole("button", { name: held.writeOwn }).click();
        await page.getByRole("button", { name: held.send }).click();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-triage-form-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });

        await page.getByRole("button", { name: held.cancel }).click();
        await page.getByRole("button", { name: held.sendDraft }).click();
        await expect(
          page.getByRole("status").filter({ hasText: "Reply sent" }),
        ).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-triage-sent-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });

        await page.getByRole("button", { name: "Answered by AI 6" }).click();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-triage-answered-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
      });
    });
  }
}
