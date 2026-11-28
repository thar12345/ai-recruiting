import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const mcp = englishMessages.V2.Mcp;
const kit = englishMessages.V2.Kit.focusChips;

function companyChip(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: kit.company })
    .getByRole("button", { name: new RegExp(`^${name}, connector`, "u") });
}

function roleChip(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: kit.role })
    .getByRole("button", { name });
}

function connection(page: Page, company: string): Locator {
  return page.getByRole("region", { name: `${company} connector` });
}

function pullButton(page: Page): Locator {
  return page.getByRole("button", {
    name: new RegExp(`^(?:${mcp.actions.pull}|${mcp.actions.pulling})$`, "u"),
  });
}

function pulledRows(page: Page): Locator {
  return page
    .getByRole("region", { name: mcp.pulled.title })
    .getByRole("row")
    .filter({ hasNot: page.getByRole("columnheader") });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 mcp on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 mcp opens on String, Company only, with the connector, Company Brain and pulled context", async ({
    page,
  }) => {
    const response = await page.goto("/v2/mcp");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(mcp.documentTitle);
    const title = page.getByRole("heading", { level: 1, name: mcp.title });
    await expect(title).toBeVisible();
    await expect(title).toHaveCSS("font-family", /Fraunces/iu);

    await expect(companyChip(page, "String")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(roleChip(page, mcp.focus.companyOnly)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      connection(page, "String").getByText(
        "Provena MCP server in String's Claude",
      ),
    ).toBeVisible();
    await expect(
      connection(page, "String").getByText(mcp.status.active),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Company Brain · String" }),
    ).toBeVisible();
    await expect(
      page.getByText("Version 4 · Updated Nov 25 at 06:12"),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(6);
  });

  test("v2 mcp pulls fresh context: Pulling…, the result, a new Brain version and the new source", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=string&role=fe");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Role Brain · Founding Engineer",
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Version 3 · Updated Nov 18 from the kickoff call"),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(4);

    await pullButton(page).click();
    await expect(pullButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(pullButton(page)).toHaveText(mcp.actions.pulling);

    await expect(connection(page, "String").getByRole("status")).toHaveText(
      "Pulled just now. 1 new source, added to the Role Brain as a new version.",
    );
    await expect(pullButton(page)).toHaveText(mcp.actions.pull);
    await expect(pullButton(page)).toBeEnabled();
    await expect(page.getByText("Version 4 · Updated just now")).toBeVisible();
    await expect(page.getByText(mcp.brain.new, { exact: true })).toHaveCount(1);
    await expect(
      page.getByText("Experience building workflow or agent tooling"),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(5);
    await expect(pulledRows(page).first()).toContainText(
      "#hiring thread with the CTO, 27 Nov",
    );

    await roleChip(page, mcp.focus.companyOnly).click();
    await expect(page).toHaveURL(/\/v2\/mcp\?company=string$/u);
    await expect(page.getByText("Version 5 · Updated just now")).toBeVisible();
    await expect(connection(page, "String").getByRole("status")).toHaveText(
      "Pulled just now. 1 new source, added to the Company Brain as a new version.",
    );
    await expect(
      page.getByText("Signed two enterprise logistics customers in November"),
    ).toBeVisible();
    await expect(pulledRows(page).first()).toContainText(
      "#announcements, 27 Nov",
    );

    await pullButton(page).click();
    await expect(connection(page, "String").getByRole("status")).toHaveText(
      mcp.pull.nothingNew,
    );
    await expect(page.getByText("Version 5 · Updated just now")).toBeVisible();
  });

  test("v2 mcp shows Northwind active in ChatGPT", async ({ page }) => {
    await page.goto("/v2/mcp");

    await companyChip(page, "Northwind").click();
    await expect(page).toHaveURL(/\/v2\/mcp\?company=northwind$/u);
    await expect(
      connection(page, "Northwind").getByText(
        "Provena MCP server in Northwind's ChatGPT",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Company Brain · Northwind",
      }),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(2);
    await expect(roleChip(page, "Senior Account Executive")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Founding Engineer" }),
    ).toHaveCount(0);
  });

  test("v2 mcp resets the role to Company only when the company changes and keeps the address in step", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=string&role=fe");
    await expect(roleChip(page, "Founding Engineer")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await roleChip(page, "Product Engineer").click();
    await expect(page).toHaveURL(/\/v2\/mcp\?company=string&role=pe$/u);

    await companyChip(page, "Lumen").click();
    await expect(page).toHaveURL(/\/v2\/mcp\?company=lumen$/u);
    await expect(roleChip(page, mcp.focus.companyOnly)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("v2 mcp warns about an inactive connector, keeps the last context and confirms a reconnect request", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=lumen");

    const card = connection(page, "Lumen");
    await expect(card.getByText(mcp.status.inactive)).toBeVisible();
    await expect(
      card.getByText(
        "Access was removed in Claude on Nov 21. Showing the context pulled before then.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: mcp.actions.pull }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Version 6 · Last updated Nov 20 at 11:05"),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(3);

    await roleChip(page, "Head of Design").click();
    await expect(
      page.getByText("Version 2 · Last updated Nov 20"),
    ).toBeVisible();
    await expect(pulledRows(page)).toHaveCount(2);

    await card.getByRole("button", { name: "Ask Lumen to reconnect" }).click();
    await expect(
      card.getByRole("button", { name: mcp.actions.sending }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Asked Lumen to reconnect.")).toBeVisible();
    await expect(card.getByText(mcp.connection.reconnectAsked)).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Ask Lumen to reconnect" }),
    ).toBeEnabled();
  });

  test("v2 mcp shows the invite and an empty state for Harbor and confirms a resent invite", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=harbor");

    const card = connection(page, "Harbor");
    await expect(card.getByText(mcp.status.notConnected)).toBeVisible();
    await expect(
      card.getByText("Sent Nov 26 to ops@harbor.example"),
    ).toBeVisible();
    await expect(card.getByText("mcp.provena.example/c/harbor")).toBeVisible();
    await expect(
      page.getByRole("group", { name: kit.role }).getByText(kit.noRoles),
    ).toBeVisible();
    await expect(page.getByText(mcp.empty.title)).toBeVisible();
    await expect(
      page.getByRole("region", { name: mcp.pulled.title }),
    ).toHaveCount(0);

    await card.getByRole("button", { name: mcp.actions.resend }).click();
    await expect(page.getByText("Invite resent to Harbor.")).toBeVisible();
    await expect(
      card.getByText("Resent Nov 27 to ops@harbor.example"),
    ).toBeVisible();
  });

  test("v2 mcp opens on the focus named in the address and ignores an unknown one", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=string&role=pe");
    await expect(roleChip(page, "Product Engineer")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.goto("/v2/mcp?role=hod");
    await expect(companyChip(page, "Lumen")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.goto("/v2/mcp?company=northwind&role=fe");
    await expect(roleChip(page, mcp.focus.companyOnly)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.goto("/v2/mcp?company=nonsense");
    await expect(companyChip(page, "String")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("v2 mcp reaches the failed pull from ?state=pull-fails", async ({
    page,
  }) => {
    await page.goto("/v2/mcp?company=string&state=pull-fails");

    await pullButton(page).click();
    await expect(connection(page, "String").getByRole("status")).toHaveText(
      mcp.pull.failed,
    );
    await expect(pullButton(page)).toBeEnabled();
    await expect(pullButton(page)).toHaveText(mcp.actions.pull);
    await expect(page.getByText(mcp.brain.new, { exact: true })).toHaveCount(0);

    await roleChip(page, "Founding Engineer").click();
    await expect(page).toHaveURL(
      /\/v2\/mcp\?company=string&role=fe&state=pull-fails$/u,
    );
  });

  test("v2 mcp copies the connector URL and says so", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/v2/mcp");

    await page.getByRole("button", { name: mcp.actions.copyUrl }).click();

    await expect(page.getByText(mcp.toast.copied)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "mcp.provena.example/c/string",
    );
  });
});

test.describe("v2 mcp on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 mcp stacks the connection facts, folds the pulled context into a summary line and never scrolls sideways", async ({
    page,
  }) => {
    await page.goto("/v2/mcp");

    const card = connection(page, "String");
    const connectedBy = await card
      .getByText(mcp.connection.connectedBy, { exact: true })
      .boundingBox();
    const connectedOn = await card
      .getByText(mcp.connection.connectedOn, { exact: true })
      .boundingBox();
    const lastPull = await card
      .getByText(mcp.connection.lastPull, { exact: true })
      .boundingBox();
    expect(connectedOn?.y).toBeGreaterThan(connectedBy?.y ?? 0);
    expect(connectedOn?.x).toBe(connectedBy?.x);
    expect(lastPull?.y).toBeGreaterThan(connectedOn?.y ?? 0);

    const table = page.getByRole("region", { name: mcp.pulled.title });
    await expect(
      table.getByRole("columnheader", { name: mcp.pulled.type }),
    ).toBeHidden();
    await expect(table.getByText("Document · Nov 4 · 2 items")).toBeVisible();
    await expect(table.getByText("Board update, Oct 2026")).toBeVisible();

    await roleChip(page, "Founding Engineer").click();
    await expectNoHorizontalOverflow(page);
    await companyChip(page, "Harbor").click();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 mcp at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      for (const company of ["string", "lumen", "harbor"] as const) {
        test(`v2 mcp has no axe violations for ${company} at ${viewport.label} in ${scheme}`, async ({
          page,
        }, testInfo) => {
          await page.goto(`/v2/mcp?company=${company}`);
          await expect(
            page.getByRole("heading", { level: 1, name: mcp.title }),
          ).toBeVisible();
          if (scheme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/u);
          }

          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-mcp-${company}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-mcp-${company}-${viewport.label}-${scheme}`,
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
