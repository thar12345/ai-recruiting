import { expect, test, type Locator } from "@playwright/test";
import { expectNoAccessibilityViolations } from "./accessibility";

async function expectReachableControl(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport();
  expect(
    await control.evaluate(
      (element) =>
        element.scrollWidth <= element.clientWidth + 1 &&
        element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
}

async function open(page: import("@playwright/test").Page, query = "") {
  await page.goto(`/${query}`);
  await page
    .getByRole("button", { name: "Open synthetic Publish dialog" })
    .click();
  return page.getByRole("dialog", { name: "Publish candidates" });
}

test.describe("synthetic unmounted Publish dialog", () => {
  test("loads once, preserves order, traps keyboard focus, skips suppression and restores the trigger", async ({
    page,
  }) => {
    const dialog = await open(page, "?scenario=loading");
    await expect(
      dialog.getByRole("status", { name: "Loading the Ready pool" }),
    ).toBeVisible();
    await expect(dialog.locator('[data-slot="skeleton"]')).toHaveCount(5);
    await expect(
      dialog.getByRole("button", { name: "Publish 0 candidates" }),
    ).toBeDisabled();
    await page.evaluate(() => window.publishHarness.releaseRead());
    const first = dialog.getByRole("checkbox", {
      name: "Synthetic candidate 2",
    });
    await expect(first).toBeFocused();
    await expect(
      dialog
        .getByRole("list", { name: "Ready candidates" })
        .getByRole("checkbox"),
    ).toHaveCount(3);
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 1" }),
    ).toBeDisabled();
    await expect(dialog.getByText(/Spam complaint/)).toBeVisible();
    await page.keyboard.press("Space");
    await expect(
      dialog.getByRole("checkbox", { name: "Select all" }),
    ).toHaveAttribute("aria-checked", "mixed");
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 3" }),
    ).toBeFocused();
    await page.keyboard.press("Space");
    await dialog.getByRole("button", { name: "Publish 2 candidates" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Open synthetic Publish dialog" }),
    ).toBeFocused();
    expect(
      await page.evaluate(() =>
        window.publishHarness.requests().map((request) => request.candidacyIds),
      ),
    ).toEqual([
      [
        "10000000-0000-4000-8000-000000000002",
        "10000000-0000-4000-8000-000000000003",
      ],
    ]);
  });
  test("refuses empty, all-suppressed and unreadable pools without selectable fallback", async ({
    page,
  }) => {
    for (const scenario of ["empty", "suppressed", "unavailable"]) {
      const dialog = await open(page, `?scenario=${scenario}`);
      if (scenario === "unavailable") {
        await expect(dialog.getByRole("alert")).toHaveText(
          "The Ready pool could not be loaded — nothing was published.",
        );
        await expect(dialog.getByRole("checkbox")).toHaveCount(0);
      } else {
        await expect(
          dialog.getByRole("button", { name: "Publish 0 candidates" }),
        ).toBeDisabled();
        await expect(
          dialog.getByRole("checkbox", { name: "Select all" }),
        ).toBeDisabled();
      }
      expect(
        await page.evaluate(() => window.publishHarness.requests().length),
      ).toBe(0);
    }
  });
  test("preserves exact replay identity after unknown response and changed gates", async ({
    page,
  }) => {
    const dialog = await open(page, "?scenario=unknown");
    await dialog
      .getByRole("checkbox", { name: "Synthetic candidate 2" })
      .click();
    await dialog.getByRole("button", { name: "Publish 1 candidate" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "We could not confirm whether these candidates were published. Retry to check.",
    );
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await expectReachableControl(
      dialog.getByRole("button", { name: "Retry to check" }),
    );
    await dialog
      .getByRole("button", { name: "Close", exact: true })
      .first()
      .click();
    await page.evaluate(() =>
      window.publishHarness.changeGate("review_needed", true),
    );
    await page
      .getByRole("button", { name: "Open synthetic Publish dialog" })
      .click();
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 2" }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: "Retry to check" }).click();
    await expect(dialog).toBeHidden();
    const requests = await page.evaluate(() =>
      window.publishHarness.requests(),
    );
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
  });
  test("blocks close, outside dismissal and Escape during a pending confirmation", async ({
    page,
  }) => {
    const dialog = await open(page, "?scenario=pending");
    await dialog
      .getByRole("checkbox", { name: "Synthetic candidate 2" })
      .click();
    await dialog.getByRole("button", { name: "Publish 1 candidate" }).click();
    await expect(dialog).toHaveAttribute("aria-busy", "true");
    for (const close of await dialog
      .getByRole("button", { name: "Close", exact: true })
      .all())
      await expect(close).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.mouse.click(2, 2);
    await expect(dialog).toBeVisible();
    expect(
      await page.evaluate(() => window.publishHarness.requests().length),
    ).toBe(1);
    await page.evaluate(() => window.publishHarness.releaseConfirmation());
    await expect(dialog).toBeHidden();
  });
  test("names exclusions and keeps a conflicting request closed until reopening", async ({
    page,
  }) => {
    const dialog = await open(page, "?scenario=exclusions");
    await dialog.getByRole("checkbox", { name: "Select all" }).click();
    await dialog.getByRole("button", { name: "Publish 2 candidates" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Synthetic candidate 2 — No longer in the Ready pool",
    );
    await expect(dialog.getByRole("alert")).toContainText(
      "Synthetic candidate 3 — No longer in the Ready pool",
    );
    await open(page, "?scenario=conflict");
    await dialog
      .getByRole("checkbox", { name: "Synthetic candidate 2" })
      .click();
    await dialog.getByRole("button", { name: "Publish 1 candidate" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "close and open the dialog again",
    );
    await expect(
      dialog.getByRole("button", { name: "Publish 1 candidate" }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 3" }),
    ).toBeDisabled();
  });
  test("displays 500 and 501 in full and enforces the explicit selection bound", async ({
    page,
  }) => {
    const dialog = await open(page, "?scenario=500");
    await expect(
      dialog
        .getByRole("list", { name: "Ready candidates" })
        .getByRole("checkbox"),
    ).toHaveCount(500);
    await dialog.getByRole("checkbox", { name: "Select all" }).click();
    await expect(
      dialog.getByRole("button", { name: "Publish 500 candidates" }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await expectReachableControl(
      dialog.getByRole("button", { name: "Publish 500 candidates" }),
    );
    await open(page, "?scenario=501");
    await expect(
      dialog
        .getByRole("list", { name: "Ready candidates" })
        .getByRole("checkbox"),
    ).toHaveCount(501);
    await expect(
      dialog.getByRole("checkbox", { name: "Select all" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(
      0,
    );
    // Real DOM click events for each explicit selection; no state injection or subset auto-selection.
    await dialog
      .getByRole("list", { name: "Ready candidates" })
      .getByRole("checkbox")
      .evaluateAll((elements) => {
        for (const element of elements.slice(0, 500))
          if (element instanceof HTMLElement) element.click();
      });
    await expect(
      dialog.getByRole("button", { name: "Publish 500 candidates" }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 501" }),
    ).toBeDisabled();
    await dialog
      .getByRole("checkbox", { name: "Synthetic candidate 1", exact: true })
      .click();
    await expect(
      dialog.getByRole("checkbox", { name: "Synthetic candidate 501" }),
    ).toBeEnabled();
    await dialog.getByRole("button", { name: "Clear selection" }).click();
    await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(
      0,
    );
  });
  for (const width of [320, 768, 1440])
    for (const theme of ["light", "dark"]) {
      test(`contains long content at ${width}px in ${theme} with 200% text and reduced motion`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({
          colorScheme: theme === "dark" ? "dark" : "light",
          reducedMotion: "reduce",
        });
        const dialog = await open(page, `?scenario=long&theme=${theme}`);
        await expect(
          dialog.getByRole("checkbox", { name: "Synthetic candidate 3" }),
        ).toBeVisible();
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "32px";
        });
        await dialog
          .getByRole("checkbox", { name: "Synthetic candidate 3" })
          .click();
        await expectReachableControl(
          dialog.getByRole("button", { name: "Publish 1 candidate" }),
        );
        const overflow = await dialog.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return Array.from(
            element.querySelectorAll<HTMLElement>(
              'button, label, [data-slot="badge"], p, li',
            ),
          )
            .filter((child) => {
              if (
                child.getClientRects().length === 0 ||
                child.classList.contains("truncate")
              )
                return false;
              const rect = child.getBoundingClientRect();
              return (
                rect.left < bounds.left - 1 ||
                rect.right > bounds.right + 1 ||
                child.scrollWidth > child.clientWidth + 1
              );
            })
            .map((child) => ({
              tag: child.tagName,
              text: child.textContent,
              clientWidth: child.clientWidth,
              scrollWidth: child.scrollWidth,
              left: child.getBoundingClientRect().left,
              right: child.getBoundingClientRect().right,
              dialogLeft: bounds.left,
              dialogRight: bounds.right,
            }));
        });
        expect(overflow).toEqual([]);
        await expect(
          dialog.getByRole("button", { name: "Close", exact: true }).first(),
        ).toBeInViewport();
        await testInfo.attach(`publish-${width}-${theme}-200`, {
          body: await dialog.screenshot({ animations: "disabled" }),
          contentType: "image/png",
        });
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          include: '[role="dialog"]',
          attachmentName: `publish-${width}-${theme}-axe`,
        });
      });
    }
});
