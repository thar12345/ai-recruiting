import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const settings = englishMessages.V2.Settings;
const members = englishMessages.Product.Settings.members;

const sectionTabs = {
  members: /^Member allowlist/u,
  connections: /^Connections/u,
  sending: /^Sending health/u,
  enrichment: /^Contact enrichment/u,
  policy: /^Spend and policy/u,
} as const;

function sectionTab(page: Page, section: keyof typeof sectionTabs): Locator {
  return page.getByRole("tab", { name: sectionTabs[section] });
}

function emailInput(page: Page): Locator {
  return page.getByRole("textbox", { name: members.form.email });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 settings on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 settings opens on the member allowlist with the five sections", async ({
    page,
  }) => {
    const response = await page.goto("/v2/settings");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(settings.documentTitle);
    const heading = page.getByRole("heading", {
      level: 1,
      name: settings.title,
    });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("font-family", /Fraunces/iu);

    await expect(
      page.getByRole("tablist", { name: settings.sections.label }),
    ).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(5);
    await expect(sectionTab(page, "members")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(sectionTab(page, "members")).toContainText("4 active");
    await expect(sectionTab(page, "connections")).toContainText(
      "1 needs attention",
    );
    await expect(sectionTab(page, "sending")).toContainText("3 mailboxes");
    await expect(
      page.getByRole("tabpanel").getByRole("heading", {
        level: 2,
        name: members.title,
      }),
    ).toBeVisible();
  });

  test("v2 settings adds and removes a member, then forgets both on reload", async ({
    page,
  }) => {
    await page.goto("/v2/settings");
    const list = page.getByRole("list", {
      name: settings.members.listLabel,
    });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(
      list.getByRole("listitem").first().getByRole("button"),
    ).toHaveCount(0);

    await emailInput(page).fill("not an email");
    await page.getByRole("button", { name: members.form.submit }).click();
    await expect(emailInput(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(members.feedback.invalidEmail)).toBeVisible();

    await emailInput(page).fill("Taylor@example.com");
    await page.getByRole("button", { name: members.form.submit }).click();
    await expect(
      page.getByRole("button", { name: members.form.pending }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(members.feedback.added)).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(5);
    await expect(list.getByText("taylor@example.com")).toBeVisible();
    await expect(list.getByText(settings.members.addedJustNow)).toBeVisible();
    await expect(emailInput(page)).toHaveValue("");
    await expect(emailInput(page)).toBeFocused();
    await expect(sectionTab(page, "members")).toContainText("5 active");

    await page
      .getByRole("button", { name: "Remove taylor@example.com" })
      .click();
    await expect(page.getByText(members.feedback.revoked)).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(emailInput(page)).toBeFocused();
    await expect(sectionTab(page, "members")).toContainText("4 active");

    await page.getByRole("button", { name: "Remove sam@example.com" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(3);

    await page.reload();
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.getByText("sam@example.com")).toBeVisible();
  });

  test("v2 settings reaches the conflict and failure answers with the trigger emails", async ({
    page,
  }) => {
    await page.goto("/v2/settings");

    await emailInput(page).fill("conflict@example.com");
    await page.getByRole("button", { name: members.form.submit }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: members.feedback.conflict }),
    ).toBeVisible();

    await emailInput(page).fill("fail@example.com");
    await page.getByRole("button", { name: members.form.submit }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: members.feedback.unavailable }),
    ).toBeVisible();
    await expect(emailInput(page)).toHaveValue("fail@example.com");
  });

  test("v2 settings changes section by keyboard and keeps it in the address", async ({
    page,
  }) => {
    await page.goto("/v2/settings");

    await sectionTab(page, "members").focus();
    await page.keyboard.press("ArrowDown");
    await expect(sectionTab(page, "connections")).toBeFocused();
    await expect(sectionTab(page, "members")).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await page.keyboard.press("Enter");
    await expect(sectionTab(page, "connections")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page).toHaveURL(/[?&]view=connections(?:&|$)/u);
    await expect(page.getByRole("tabpanel").getByRole("listitem")).toHaveCount(
      4,
    );
    await expect(page.getByText("Degraded")).toBeVisible();

    await sectionTab(page, "policy").click();
    await expect(page).toHaveURL(/[?&]view=policy(?:&|$)/u);
    await expect(page.getByRole("term")).toHaveCount(9);
    await expect(
      page.getByText("Policy version 4 · changed Nov 12, 2026 by Your Name"),
    ).toBeVisible();

    await sectionTab(page, "enrichment").click();
    await expect(page.getByText("4,210")).toBeVisible();
  });

  test("v2 settings opens a deep link and falls back for an unknown view", async ({
    page,
  }) => {
    await page.goto("/v2/settings?view=sending");
    await expect(sectionTab(page, "sending")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByText(
        "Sending today: 64 released · 61 sent · across 3 mailboxes · allowance 90.",
      ),
    ).toBeVisible();
    const region = page.getByRole("region", {
      name: settings.sending.tableLabel,
    });
    await expect(region.getByRole("row")).toHaveCount(5);
    await region.focus();
    await expect(region).toBeFocused();

    await page.goto("/v2/settings?view=bogus");
    await expect(sectionTab(page, "members")).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("v2 settings shows every section as unavailable from ?state=unavailable", async ({
    page,
  }) => {
    await page.goto("/v2/settings?state=unavailable");
    const copy = {
      members: members.feedback.unavailable,
      connections: englishMessages.Product.Settings.connections.unavailable,
      sending: settings.sending.unavailable,
      enrichment:
        englishMessages.Product.Settings.connections.crust.figuresUnavailable,
      policy:
        englishMessages.Product.AutonomousSourcing.settings.unavailable
          .description,
    } as const;

    for (const section of Object.keys(sectionTabs) as (keyof typeof copy)[]) {
      await sectionTab(page, section).click();
      await expect(
        page.getByRole("tabpanel").getByText(copy[section]),
      ).toBeVisible();
    }
  });
});

test.describe("v2 settings on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 settings stacks the section list above the panel without sideways scroll", async ({
    page,
  }) => {
    await page.goto("/v2/settings?view=sending");
    const list = await page
      .getByRole("tablist", { name: settings.sections.label })
      .boundingBox();
    const panel = await page.getByRole("tabpanel").boundingBox();

    expect(list).not.toBeNull();
    expect(panel).not.toBeNull();
    expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual(
      (panel?.y ?? 0) + 1,
    );
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 settings at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      for (const [name, path] of [
        ["members", "/v2/settings"],
        ["connections", "/v2/settings?view=connections"],
        ["sending", "/v2/settings?view=sending"],
        ["policy", "/v2/settings?view=policy"],
        ["unavailable", "/v2/settings?state=unavailable"],
      ] as const) {
        test(`v2 settings ${name} has no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
          page,
        }, testInfo) => {
          await page.goto(path);
          await expect(
            page.getByRole("heading", { level: 1, name: settings.title }),
          ).toBeVisible();
          if (scheme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/u);
          }

          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-settings-${name}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-settings-${name}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        });
      }
    });
  }
}
