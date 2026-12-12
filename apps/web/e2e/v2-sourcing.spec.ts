import type { Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { workspaceMain } from "./landmarks";

const copy = englishMessages.V2.Sourcing;
const pauseCopy = englishMessages.Product.AutonomousSourcing.role.pause;
const decisionCopy =
  englishMessages.Product.AutonomousSourcing.role.review.decision;
const views = [
  "queue",
  "personas",
  "targets",
  "cycles",
  "learnings",
  "settings",
] as const;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function cardNames(page: Page) {
  return page.getByRole("article").getByRole("heading", { level: 3 });
}

async function openSourcing(page: Page, search = "") {
  const response = await page.goto(`/v2/sourcing${search}`);

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(copy.documentTitle);
  await expect(
    page.getByRole("heading", { level: 1, name: copy.title }),
  ).toBeVisible();
}

test.describe("v2 sourcing on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 sourcing opens String's Founding Engineer with the strongest verdicts first", async ({
    page,
  }) => {
    await openSourcing(page);

    await expect(
      page.getByRole("button", { name: "Founding Engineer" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(cardNames(page)).toHaveText([
      "Aiko Tanaka",
      "Tom Okafor",
      "Rahul Mehta",
      "Grace Liu",
    ]);
    await expect(
      page.getByRole("group", { name: copy.summary.label }),
    ).toContainText("$212 of $500");
    await expect(
      page.getByRole("heading", { level: 1, name: copy.title }),
    ).toHaveCSS("font-family", /Fraunces/iu);
  });

  test("v2 sourcing asks why before rejecting, then lists the decision and undoes it", async ({
    page,
  }) => {
    await openSourcing(page);
    const reject = page.getByRole("button", { name: "Reject Aiko Tanaka" });

    await reject.click();
    const reasons = page.getByRole("group", { name: copy.queue.rejectPrompt });
    await expect(reasons).toBeVisible();
    await expect(
      reasons.getByRole("button", { name: decisionCopy.picks.wrong_level }),
    ).toBeFocused();
    await reasons.getByRole("button", { name: decisionCopy.cancel }).click();
    await expect(reasons).toBeHidden();
    await expect(reject).toBeFocused();

    await reject.click();
    await reasons
      .getByRole("button", { name: decisionCopy.picks.location })
      .click();

    await expect(cardNames(page)).toHaveText([
      "Tom Okafor",
      "Rahul Mehta",
      "Grace Liu",
    ]);
    const decided = page.getByRole("region", {
      name: copy.queue.decided.title,
    });
    await expect(decided).toContainText("Aiko Tanaka");
    await expect(decided).toContainText("Rejected · location");

    await decided
      .getByRole("button", { name: "Undo the decision on Aiko Tanaka" })
      .click();
    await expect(cardNames(page).first()).toHaveText("Aiko Tanaka");
    await expect(decided).toBeHidden();
  });

  test("v2 sourcing will not reject with Other and no note", async ({
    page,
  }) => {
    await openSourcing(page);

    await page.getByRole("button", { name: "Reject Aiko Tanaka" }).click();
    await page.getByRole("button", { name: decisionCopy.picks.other }).click();
    await page
      .getByRole("button", { name: decisionCopy.confirmReject })
      .click();

    await expect(
      page.getByRole("alert").filter({ hasText: decisionCopy.needNote }),
    ).toBeVisible();
    await expect(cardNames(page)).toHaveCount(4);

    await page
      .getByRole("textbox", { name: copy.queue.otherNoteLabel })
      .fill("Prefers contract work");
    await page
      .getByRole("button", { name: decisionCopy.confirmReject })
      .click();

    await expect(cardNames(page)).toHaveCount(3);
  });

  test("v2 sourcing approves a candidate and moves focus to the next card", async ({
    page,
  }) => {
    await openSourcing(page);

    await page.getByRole("button", { name: "Approve Aiko Tanaka" }).click();

    await expect(cardNames(page)).toHaveCount(3);
    await expect(
      page.getByRole("heading", { level: 3, name: "Tom Okafor" }),
    ).toBeFocused();
    await expect(
      page.getByRole("region", { name: copy.queue.decided.title }),
    ).toContainText(copy.queue.decided.approved);
  });

  test("v2 sourcing opens LinkedIn in a new tab", async ({ page }) => {
    await openSourcing(page);

    const link = page.getByRole("link", {
      name: "View Aiko Tanaka on LinkedIn (opens in a new tab)",
    });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("v2 sourcing explains a paused role and resumes it", async ({
    page,
  }) => {
    await openSourcing(page, "?company=string&role=pe");

    await expect(page.getByText(copy.banner.pausedPrefix)).toBeVisible();
    await page.getByRole("button", { name: pauseCopy.resume }).click();

    await expect(page.getByText(pauseCopy.resumed)).toBeVisible();
    await expect(page.getByText(copy.banner.pausedPrefix)).toBeHidden();
  });

  test("v2 sourcing shows a pause that clears itself with no Resume", async ({
    page,
  }) => {
    await openSourcing(page, "?company=lumen&role=hod");

    await expect(
      page.getByText(pauseCopy.reasons.targets_exhausted),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: pauseCopy.resume }),
    ).toHaveCount(0);
  });

  test("v2 sourcing says when there are no lessons yet", async ({ page }) => {
    await openSourcing(page, "?company=northwind&role=ae&view=learnings");

    await expect(page.getByText(copy.learnings.empty)).toBeVisible();
  });

  test("v2 sourcing accepts a suggestion without changing the brief", async ({
    page,
  }) => {
    await openSourcing(page, "?company=string&role=fe&view=learnings");

    await page
      .getByRole("button", { name: copy.learnings.suggestion.accept })
      .click();

    await expect(
      page.getByText(copy.learnings.suggestion.accepted),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.learnings.suggestion.accept }),
    ).toHaveCount(0);
  });

  test("v2 sourcing turns sourcing off from Settings and back on from the banner", async ({
    page,
  }) => {
    await openSourcing(page, "?company=string&role=fe&view=settings");
    const sourcingSwitch = page.getByRole("switch", {
      name: copy.settings.auto.title,
    });

    await sourcingSwitch.click();
    await expect(page.getByText(copy.banner.off)).toBeVisible();

    await page.getByRole("button", { name: copy.banner.turnOn }).click();
    await expect(page.getByText(copy.banner.off)).toBeHidden();
    await expect(sourcingSwitch).toBeChecked();
  });

  test("v2 sourcing steps the weekly approval target within its limits", async ({
    page,
  }) => {
    await openSourcing(page, "?company=string&role=fe&view=settings");
    const lower = page.getByRole("button", {
      name: copy.settings.target.lower,
    });

    const target = page.locator("output");
    const start = Number(await target.textContent());

    for (let step = 1; step < start; step += 1) {
      await lower.click();
      await expect(target).toHaveText(String(start - step));
    }

    await expect(target).toHaveText("1");
    await expect(lower).toHaveAttribute("aria-disabled", "true");
  });

  test("v2 sourcing shows an unavailable view, then loads it on Try again", async ({
    page,
  }) => {
    await openSourcing(page, "?company=lumen&role=hod&view=cycles");

    await expect(
      page.getByRole("alert").filter({ hasText: copy.view.unavailable }),
    ).toBeVisible();
    await page.getByRole("button", { name: copy.view.retry }).click();

    await expect(
      page.getByRole("region", { name: copy.cycles.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: copy.view.unavailable }),
    ).toHaveCount(0);
  });

  test("v2 sourcing reaches the loading and unavailable states from the address", async ({
    page,
  }) => {
    await openSourcing(page, "?state=loading");
    await expect(
      workspaceMain(page).getByText(copy.view.loading, { exact: true }),
    ).toBeAttached();
    await expect(cardNames(page)).toHaveCount(0);

    await openSourcing(page, "?state=unavailable&view=targets");
    await expect(
      page.getByRole("alert").filter({ hasText: copy.view.unavailable }),
    ).toBeVisible();
  });

  test("v2 sourcing adds a target company, and shows the error for fail", async ({
    page,
  }) => {
    await openSourcing(page, "?company=string&role=fe&view=targets");

    await page.getByRole("button", { name: copy.targets.add }).click();
    const dialog = page.getByRole("dialog", { name: copy.targets.modal.title });
    await dialog.getByLabel(copy.targets.modal.company).fill("fail");
    await dialog.getByRole("button", { name: copy.targets.modal.save }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      copy.targets.modal.error,
    );

    await dialog.getByLabel(copy.targets.modal.company).fill("Mosaic Data");
    await dialog.getByRole("button", { name: copy.targets.modal.save }).click();

    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("cell", { name: "Mosaic Data", exact: true }),
    ).toBeVisible();
  });

  test("v2 sourcing edits a persona into a new version", async ({ page }) => {
    await openSourcing(page, "?company=string&role=fe&view=personas");

    await page
      .getByRole("button", { name: "Edit the Quillpay persona" })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Edit the Quillpay persona",
    });
    await dialog
      .getByLabel(copy.personas.modal.rationale)
      .fill("Product teams after layoffs");
    await dialog
      .getByRole("button", { name: copy.personas.modal.save })
      .click();

    await expect(dialog).toBeHidden();
    const card = page.getByRole("listitem").filter({ hasText: "Quillpay" });
    await expect(card).toContainText("Version 2");
    await expect(card).toContainText("Edited by Your Name");
  });

  test("v2 sourcing picks the company's first role and keeps the address in step", async ({
    page,
  }) => {
    await openSourcing(page);

    await page.getByRole("button", { name: "Northwind" }).click();
    await expect(
      page.getByRole("button", { name: "Senior Account Executive" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/company=northwind&role=ae&view=queue/u);

    await page.getByRole("button", { name: /^Cycles/u }).click();
    await expect(page).toHaveURL(/role=ae&view=cycles/u);
  });

  test("v2 sourcing shows nothing below the role chips for Harbor", async ({
    page,
  }) => {
    await openSourcing(page, "?company=harbor");

    await expect(
      page.getByText(englishMessages.V2.Kit.focusChips.noRoles),
    ).toBeVisible();
    await expect(
      page.getByRole("group", { name: copy.views.label }),
    ).toHaveCount(0);
    await expect(page.getByText(copy.focus.pickRole.title)).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 sourcing at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 sourcing has no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        for (const view of views) {
          await openSourcing(page, `?company=string&role=fe&view=${view}`);
          if (scheme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/u);
          } else {
            await expect(page.locator("html")).not.toHaveClass(/dark/u);
          }

          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-sourcing-${view}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-sourcing-${view}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        }
      });
    });
  }
}

test.describe("v2 sourcing on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 sourcing keeps each state inside the screen width", async ({
    page,
  }) => {
    for (const search of [
      "?company=string&role=pe",
      "?company=harbor",
      "?company=lumen&role=hod&view=cycles",
      "?state=loading",
    ]) {
      await openSourcing(page, search);
      await expectNoHorizontalOverflow(page);
    }
  });
});
