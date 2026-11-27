import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const outreach = englishMessages.V2.Outreach;
const awaitingRole = "Senior Account Executive";
const foundingEngineer = "Founding Engineer";
const outreachPath = "/v2/outreach";

/** Nothing on this screen may reach a server: it only shows sample data. */
function recordServerRequests(page: Page) {
  const requests: string[] = [];

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isServerAction = request.headers()["next-action"] !== undefined;
    const isWrite =
      !["GET", "HEAD", "OPTIONS"].includes(request.method()) &&
      url.pathname.startsWith("/v2");

    if (isServerAction || isWrite) {
      requests.push(`${request.method()} ${url.pathname}`);
    }
  });

  return requests;
}

function picker(page: Page) {
  return page.getByRole("group", { name: outreach.picker.label });
}

function noteRegion(page: Page) {
  return page.getByRole("status").filter({ hasText: /\S/u }).first();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 outreach on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 outreach opens on the template awaiting approval and walks its steps", async ({
    page,
  }) => {
    const response = await page.goto(outreachPath);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(outreach.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: outreach.title }),
    ).toBeVisible();

    await expect(
      picker(page).getByRole("button", {
        name: new RegExp(awaitingRole, "u"),
        pressed: true,
      }),
    ).toContainText(outreach.status.awaiting);
    await expect(
      page.getByRole("button", { name: outreach.approval.approve }),
    ).toBeVisible();

    const canvas = page.getByRole("region", { name: outreach.canvas.label });
    await canvas.getByRole("button", { name: /Step 2 of 3/u }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Step 2" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Following up in case my last note got buried/u),
    ).toBeVisible();
  });

  test("v2 outreach asks for changes, shows both errors, then sends the note", async ({
    page,
  }) => {
    const serverRequests = recordServerRequests(page);
    await page.goto(outreachPath);

    await page
      .getByRole("button", { name: outreach.approval.requestChanges })
      .click();
    const field = page.getByRole("textbox", { name: outreach.changes.label });
    await expect(field).toBeFocused();

    await page.getByRole("button", { name: outreach.changes.submit }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      outreach.changes.errors.required,
    );

    await field.fill("fail");
    await page.getByRole("button", { name: outreach.changes.submit }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      outreach.changes.errors.failed,
    );
    await expect(field).toHaveValue("fail");

    await field.fill("Make step 1 shorter");
    await page.getByRole("button", { name: outreach.changes.submit }).click();

    const note = page
      .getByRole("status")
      .filter({ hasText: outreach.notes.changesRequested });
    await expect(note).toBeVisible();
    await expect(note).toBeFocused();
    await expect(
      page.getByRole("button", { name: outreach.approval.approve }),
    ).toHaveCount(0);
    await expect(
      picker(page).getByRole("button", {
        name: new RegExp(awaitingRole, "u"),
      }),
    ).toContainText(outreach.status.changesRequested);
    expect(serverRequests).toEqual([]);
  });

  test("v2 outreach approves the template and forgets it on reload", async ({
    page,
  }) => {
    const serverRequests = recordServerRequests(page);
    await page.goto(outreachPath);

    await page.getByRole("button", { name: outreach.approval.approve }).click();

    const note = noteRegion(page);
    await expect(note).toContainText("Template approved and frozen");
    await expect(note).toBeFocused();
    const stats = page.getByRole("group", {
      name: outreach.approval.statsLabel,
    });
    await expect(stats).toContainText(outreach.approval.stats.contacted);
    await expect(
      page.getByRole("region", { name: outreach.held.title }),
    ).toContainText(outreach.held.empty);
    await expect(
      page.getByRole("button", { name: outreach.approval.requestChanges }),
    ).toHaveCount(0);

    await page.reload();

    await expect(
      page.getByRole("button", { name: outreach.approval.approve }),
    ).toBeVisible();
    expect(serverRequests).toEqual([]);
  });

  test("v2 outreach resolves the held message from a deep link", async ({
    page,
  }) => {
    const serverRequests = recordServerRequests(page);
    await page.goto(`${outreachPath}?role=fe`);

    await expect(
      picker(page).getByRole("button", {
        name: new RegExp(foundingEngineer, "u"),
        pressed: true,
      }),
    ).toBeVisible();
    const held = page.getByRole("region", { name: outreach.held.title });
    await expect(held.getByRole("article")).toContainText("Ben Carter");
    await expect(
      page.getByRole("button", { name: outreach.approval.requestChanges }),
    ).toHaveCount(0);

    await held
      .getByRole("button", { name: outreach.held.sendWithoutLine })
      .click();

    await expect(held.getByRole("article")).toHaveCount(0);
    await expect(held).toContainText(outreach.held.empty);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Ben Carter: sent without the personalised line." }),
    ).toBeVisible();
    await expect(
      held.getByRole("heading", { name: outreach.held.title }),
    ).toBeFocused();
    expect(serverRequests).toEqual([]);
  });

  test("v2 outreach previews a candidate, sends a simulated test and returns focus", async ({
    page,
  }) => {
    const serverRequests = recordServerRequests(page);
    await page.goto(outreachPath);

    const trigger = page.getByRole("button", {
      name: outreach.editor.previewButton,
    });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: outreach.preview.title });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Hi Daniel,");

    for (let press = 0; press < 8; press += 1) {
      await page.keyboard.press("Tab");
      await expect(dialog.locator(":focus")).toHaveCount(1);
    }

    const group = dialog.getByRole("radiogroup", {
      name: outreach.preview.candidate,
    });
    await group.getByRole("radio", { name: /Daniel Reyes/u }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(
      group.getByRole("radio", { name: /Maya Brooks/u }),
    ).toBeChecked();
    await expect(dialog).toContainText("Hi Maya,");

    await dialog.getByRole("button", { name: outreach.preview.send }).click();
    await expect(dialog).toContainText(
      "Test sent to you@example.com. Nothing was sent to the candidate.",
    );

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(serverRequests).toEqual([]);
  });

  test("v2 outreach shows its empty state on request", async ({ page }) => {
    await page.goto(`${outreachPath}?state=empty`);

    await expect(page.getByText(outreach.picker.empty.title)).toBeVisible();
    await expect(picker(page)).toHaveCount(0);
  });

  test("v2 outreach styles the sequence canvas and editor", async ({
    page,
  }) => {
    await page.goto(outreachPath);

    const canvas = page.getByRole("region", { name: outreach.canvas.label });
    const editor = page.getByRole("region", { name: "Step 1" });
    const canvasBox = await canvas.boundingBox();
    const editorBox = await editor.boundingBox();

    expect(canvasBox?.x).toBeLessThan(editorBox?.x ?? 0);
    expect(editorBox?.width).toBeGreaterThan(canvasBox?.width ?? 0);
    await expect(editor.getByRole("list", { name: "Variables" })).toBeVisible();
    await expect(editor.locator("textarea, input")).toHaveCount(0);
  });
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`v2 outreach in ${scheme}`, () => {
    test.use({ colorScheme: scheme, viewport: { height: 900, width: 1_440 } });

    test(`v2 outreach has no axe violations in ${scheme}`, async ({
      page,
    }, testInfo) => {
      await page.goto(`${outreachPath}?role=fe`);
      await expect(
        page.getByRole("heading", { level: 1, name: outreach.title }),
      ).toBeVisible();
      if (scheme === "dark") {
        await expect(page.locator("html")).toHaveClass(/dark/u);
      }

      await expectNoAccessibilityViolations({
        attachmentName: `v2-outreach-${scheme}-axe-results`,
        page,
        testInfo,
      });

      await page
        .getByRole("button", { name: outreach.editor.previewButton })
        .click();
      await expect(
        page.getByRole("dialog", { name: outreach.preview.title }),
      ).toBeVisible();
      await expectNoAccessibilityViolations({
        attachmentName: `v2-outreach-${scheme}-dialog-axe-results`,
        page,
        testInfo,
      });
      await testInfo.attach(`v2-outreach-${scheme}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });

    test(`v2 outreach has no axe violations on the awaiting template in ${scheme}`, async ({
      page,
    }, testInfo) => {
      await page.goto(outreachPath);
      await page
        .getByRole("button", { name: outreach.approval.requestChanges })
        .click();
      await expect(
        page.getByRole("textbox", { name: outreach.changes.label }),
      ).toBeFocused();

      await expectNoAccessibilityViolations({
        attachmentName: `v2-outreach-${scheme}-awaiting-axe-results`,
        page,
        testInfo,
      });
    });
  });
}

test.describe("v2 outreach on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 outreach stacks the sequence above the step and does not scroll sideways", async ({
    page,
  }, testInfo) => {
    await page.goto(outreachPath);

    const canvas = await page
      .getByRole("region", { name: outreach.canvas.label })
      .boundingBox();
    const editor = await page
      .getByRole("region", { name: "Step 1" })
      .boundingBox();

    expect(canvas).not.toBeNull();
    expect(editor).not.toBeNull();
    expect(canvas?.y).toBeLessThan(editor?.y ?? 0);
    await expectNoHorizontalOverflow(page);

    await page
      .getByRole("button", { name: outreach.editor.previewButton })
      .click();
    await expect(
      page.getByRole("dialog", { name: outreach.preview.title }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("v2-outreach-390px", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
});
