import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const clients = englishMessages.V2.Clients;
const kit = englishMessages.V2.Kit.focusChips;
const productRoles = englishMessages.Product.Roles;
const productCompanies = englishMessages.Product.Companies;
const createRole = productRoles.create;
const createCompany = productCompanies.create;
const common = englishMessages.Product.Common;

function cards(page: Page): Locator {
  return page.getByRole("article");
}

function companyRow(page: Page): Locator {
  return page.getByRole("group", { name: kit.company, exact: true });
}

function roleRow(page: Page): Locator {
  return page.getByRole("group", { name: kit.role, exact: true });
}

function newRoleButton(page: Page): Locator {
  return page.getByRole("button", { name: clients.newRole });
}

function newCompanyButton(page: Page): Locator {
  return page.getByRole("button", { name: createCompany.trigger });
}

async function openNewCompany(page: Page): Promise<Locator> {
  await newCompanyButton(page).click();
  const dialog = page.getByRole("dialog", { name: createCompany.title });
  await expect(dialog).toBeVisible();

  return dialog;
}

async function fillCompany(dialog: Locator, name: string, domain: string) {
  await dialog.getByRole("textbox", { name: createCompany.name }).fill(name);
  await dialog
    .getByRole("textbox", { name: createCompany.domain })
    .fill(domain);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 clients on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 clients shows every company, three cards in a row and Harbor dashed below, then all roles", async ({
    page,
  }) => {
    const response = await page.goto("/v2/clients");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(clients.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: clients.title }),
    ).toBeVisible();

    await expect(companyRow(page).getByRole("button")).toHaveText([
      kit.allCompanies,
      "String",
      "Northwind",
      "Lumen",
      "Harbor",
    ]);
    await expect(
      companyRow(page).getByRole("button", { name: kit.allCompanies }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(roleRow(page).getByRole("button")).toHaveText([kit.allRoles]);

    await expect(cards(page)).toHaveCount(4);
    const boxes = await Promise.all(
      [0, 1, 2, 3].map((index) => cards(page).nth(index).boundingBox()),
    );
    expect(boxes[0]?.y).toBe(boxes[1]?.y);
    expect(boxes[1]?.y).toBe(boxes[2]?.y);
    expect(boxes[3]?.y).toBeGreaterThan(
      (boxes[0]?.y ?? 0) + (boxes[0]?.height ?? 0),
    );
    await expect(cards(page).nth(3).locator("> *").first()).toHaveCSS(
      "border-top-style",
      "dashed",
    );
    await expect(
      cards(page).nth(0).getByRole("heading", { level: 2 }),
    ).toHaveCSS("font-family", /Fraunces/iu);

    await expect(
      page.getByRole("heading", { level: 2, name: clients.list.allRoles }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Active 4" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page
        .getByRole("list", { name: productRoles.table.views.active.title })
        .getByRole("button"),
    ).toHaveCount(4);
  });

  test("v2 clients shows one company's card and only its roles", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=string");

    await expect(
      companyRow(page).getByRole("button", { name: "String" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(roleRow(page).getByRole("button")).toHaveText([
      kit.allRoles,
      "Founding Engineer",
      "Product Engineer",
    ]);
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText("string.example");
    await expect(
      page.getByRole("heading", { level: 2, name: "String roles" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Active 2" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Draft 0" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Archived 1" }),
    ).toBeVisible();
    await expect(page.getByText("Head of Design")).toHaveCount(0);
  });

  test("v2 clients lists a company's Draft in its Role row", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=northwind");

    await expect(roleRow(page).getByRole("button")).toHaveText([
      kit.allRoles,
      "Senior Account Executive",
      "Growth Marketer",
    ]);
  });

  test("v2 clients says a company has no roles in the Role row and the list", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=harbor");

    await expect(roleRow(page).getByText(kit.noRoles)).toBeVisible();
    await expect(roleRow(page).getByRole("button")).toHaveCount(0);
    await expect(page.getByText("No active roles at Harbor.")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Harbor roles" }),
    ).toBeVisible();
    await expect(cards(page).first().locator("> *").first()).toHaveCSS(
      "border-top-style",
      "dashed",
    );
  });

  test("v2 clients shows one role's details and opens the screens that work it", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=string&role=fe");

    await expect(
      roleRow(page).getByRole("button", { name: "Founding Engineer" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(cards(page).filter({ hasText: "string.example" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("table")).toHaveCount(0);

    const detail = page.getByRole("region", { name: "Founding Engineer" });
    await expect(detail).toContainText("String");
    await expect(detail).toContainText("Round 3 · sourcing");
    await expect(detail).toContainText("Priya Shah, CTO");
    await expect(detail).toContainText("London, hybrid");
    await expect(detail).toContainText("£90k–£110k + EMI options");
    await expect(detail).toContainText("Version 3 · updated Nov 18");
    await expect(detail).toContainText("Sep 2, 2026");

    const openIn = page.getByRole("group", { name: clients.detail.openIn });
    await expect(openIn.getByRole("link")).toHaveText([
      "Sourcing",
      "Outreach",
      "Triage",
      "Candidates",
      "MCP",
    ]);
    await openIn.getByRole("link", { name: "Sourcing" }).click();
    await expect(page).toHaveURL(
      /\/v2\/sourcing\?company=string&role=fe(?:&|$)/u,
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.V2.Sourcing.title,
      }),
    ).toBeVisible();
  });

  test("v2 clients shows a paused role with no CPL, a Draft and an archived role", async ({
    page,
  }) => {
    await page.goto("/v2/clients?role=pe");
    const paused = page.getByRole("region", { name: "Product Engineer" });
    await expect(paused).toContainText("Unassigned");
    await expect(paused).toContainText("Paused");

    await page.goto("/v2/clients?role=draft-growth-marketer");
    const draft = page.getByRole("region", { name: "Growth Marketer" });
    await expect(draft).toContainText(clients.detail.draftTag);
    await expect(draft).toContainText("Salary band · Hiring manager");
    await expect(
      page.getByRole("group", { name: clients.detail.openIn }),
    ).toHaveCount(0);

    await page.goto("/v2/clients?role=archived-staff-engineer");
    const archived = page.getByRole("region", { name: "Staff Engineer" });
    await expect(archived).toContainText("Hired");
    await expect(archived).toContainText("12 Oct 2026");
    await expect(
      roleRow(page).getByRole("button", { name: "Staff Engineer" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 clients writes company and role focus into the address and Back steps through them", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await companyRow(page).getByRole("button", { name: "String" }).click();
    await expect(page).toHaveURL("/v2/clients?company=string");
    await expect(cards(page)).toHaveCount(1);

    await roleRow(page)
      .getByRole("button", { name: "Founding Engineer" })
      .click();
    await expect(page).toHaveURL("/v2/clients?company=string&role=fe");
    await expect(
      page.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();

    await companyRow(page).getByRole("button", { name: "Northwind" }).click();
    await expect(page).toHaveURL("/v2/clients?company=northwind");
    await expect(
      roleRow(page).getByRole("button", { name: kit.allRoles }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goBack();
    await expect(page).toHaveURL("/v2/clients?company=string&role=fe");
    await expect(
      page.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL("/v2/clients?company=string");
    await expect(cards(page)).toHaveCount(1);
    await expect(
      roleRow(page).getByRole("button", { name: kit.allRoles }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 clients keeps the view across a reload and in a shared link", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=string&role=pe");
    await page.reload();

    await expect(
      page.getByRole("region", { name: "Product Engineer" }),
    ).toBeVisible();
    await expect(page).toHaveURL("/v2/clients?company=string&role=pe");

    await page.goto("/v2/clients?company=lumen&view=archived");
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Archived 1" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Staff Engineer")).toBeVisible();
  });

  test("v2 clients focuses a company from its card name and moves focus to its chip", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await cards(page)
      .nth(2)
      .getByRole("link", { name: "Lumen", exact: true })
      .click();

    await expect(page).toHaveURL("/v2/clients?company=lumen");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first().getByRole("link")).toHaveCount(0);
    await expect(
      companyRow(page).getByRole("button", { name: "Lumen" }),
    ).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL("/v2/clients");
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 clients replaces the history entry when the tab changes", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await companyRow(page).getByRole("button", { name: "String" }).click();
    await expect(page).toHaveURL("/v2/clients?company=string");

    await page.getByRole("button", { name: "Archived 1" }).click();
    await expect(page).toHaveURL("/v2/clients?company=string&view=archived");
    await expect(page.getByText("Brand Designer")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL("/v2/clients");
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 clients reaches a role's Sourcing queue from its row through the role detail", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await page.getByRole("button", { name: /^Founding Engineer, / }).click();
    await expect(
      page.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();
    await page
      .getByRole("group", { name: clients.detail.openIn })
      .getByRole("link", { name: "Sourcing" })
      .click();

    await expect(page).toHaveURL(
      /\/v2\/sourcing\?company=string&role=fe(?:&|$)/u,
    );
  });

  test("v2 clients lands an old Roles address on the matching Clients view", async ({
    page,
  }) => {
    await page.goto("/v2/roles?view=draft");
    await expect(page).toHaveURL("/v2/clients?view=draft");
    await expect(page.getByRole("button", { name: "Draft 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.goto("/v2/roles?company=harbor&view=archived");
    await expect(page).toHaveURL("/v2/clients?company=harbor&view=archived");
    await expect(
      page.getByRole("button", { name: "Archived 0" }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goto("/v2/roles?company=string&role=fe");
    await expect(page).toHaveURL("/v2/clients?company=string&role=fe");
    await expect(
      page.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();

    await page.goto("/v2/roles");
    await expect(page).toHaveURL("/v2/clients");
    await expect(
      page.getByRole("heading", { level: 1, name: clients.title }),
    ).toBeVisible();
  });

  test("v2 clients lands an old Companies address on the matching Clients view", async ({
    page,
  }) => {
    await page.goto("/v2/companies?company=string");
    await expect(page).toHaveURL("/v2/clients?company=string");
    await expect(cards(page)).toHaveCount(1);

    await page.goto("/v2/companies?state=empty");
    await expect(page).toHaveURL("/v2/clients?state=empty");

    await page.goto("/v2/companies");
    await expect(page).toHaveURL("/v2/clients");
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 clients creates a Draft end to end and returns focus to New role", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: createRole.title });
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: createRole.submit }).click();
    await expect(dialog.getByText(createRole.company.required)).toBeVisible();
    await expect(dialog.getByText(createRole.roleTitle.required)).toBeVisible();

    await dialog.getByRole("button", { name: "Northwind" }).click();
    await dialog.getByLabel(createRole.roleTitle.label).fill("Growth Lead");
    await dialog.getByRole("button", { name: createRole.submit }).click();

    await expect(
      dialog.getByRole("button", { name: createRole.submitting }),
    ).toBeDisabled();
    await expect(dialog).toBeHidden();

    await expect(
      page
        .getByRole("status")
        .getByText("Growth Lead at Northwind was created as a Draft."),
    ).toBeVisible();
    await expect(page).toHaveURL("/v2/clients?company=northwind&view=draft");
    await expect(page.getByRole("button", { name: "Draft 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      page
        .getByRole("list", { name: productRoles.table.views.draft.title })
        .getByRole("button", { name: /^Growth Lead, / }),
    ).toContainText(
      englishMessages.V2.Roles.draft.setup.awaitingJobDescription,
    );
    await expect(newRoleButton(page)).toBeFocused();

    await roleRow(page).getByRole("button", { name: "Growth Lead" }).click();
    await expect(
      page.getByRole("region", { name: "Growth Lead" }),
    ).toContainText(clients.detail.draftTag);
  });

  test("v2 clients keeps the entries and shows the error when the simulated role request fails", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: createRole.title });

    await dialog.getByRole("button", { name: "Northwind" }).click();
    await dialog.getByLabel(createRole.roleTitle.label).fill("Growth Lead");
    await dialog
      .getByLabel(createRole.managerEmail.label)
      .fill("unavailable@example.com");
    await dialog.getByRole("button", { name: createRole.submit }).click();

    await expect(
      dialog.getByText(createRole.feedback.unavailable),
    ).toBeVisible();
    await expect(dialog.getByLabel(createRole.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );
    await expect(
      dialog.getByRole("button", { name: createRole.submit }),
    ).toBeEnabled();
  });

  test("v2 clients asks before discarding a dirty New role form", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: createRole.title });
    await dialog.getByLabel(createRole.roleTitle.label).fill("Growth Lead");

    await page.keyboard.press("Escape");
    const discard = page.getByRole("dialog", {
      name: createRole.discard.title,
    });
    await expect(discard).toBeVisible();
    await discard
      .getByRole("button", { name: createRole.discard.keepEditing })
      .click();
    await expect(discard).toBeHidden();
    await expect(dialog.getByLabel(createRole.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );

    await dialog.getByRole("button", { name: common.cancel }).click();
    await page
      .getByRole("dialog", { name: createRole.discard.title })
      .getByRole("button", { name: createRole.discard.confirm })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(newRoleButton(page)).toBeFocused();
  });

  test("v2 clients keeps focus in the New company dialog and returns it on Escape", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    const dialog = await openNewCompany(page);

    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      // Base UI's focus guards hold focus for a frame before sending it back in.
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.activeElement?.closest('[role="dialog"]') != null,
            ),
          { message: `Tab ${step + 1}` },
        )
        .toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(newCompanyButton(page)).toBeFocused();
  });

  test("v2 clients creates a company in the browser only", async ({ page }) => {
    await page.goto("/v2/clients?company=string");
    const dialog = await openNewCompany(page);

    await dialog.getByRole("button", { name: createCompany.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      createCompany.errors.invalid,
    );
    await expect(
      dialog.getByRole("textbox", { name: createCompany.name }),
    ).toBeFocused();

    await fillCompany(dialog, "Ridgeway", "ridgeway.example");
    await dialog.getByRole("button", { name: createCompany.submit }).click();
    await expect(
      dialog.getByRole("button", { name: createCompany.pending }),
    ).toBeVisible();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status")).toContainText(
      clients.toast.companyCreated.replace("{name}", "Ridgeway"),
    );
    await expect(page).toHaveURL("/v2/clients");
    await expect(cards(page)).toHaveCount(5);
    await expect(cards(page).first()).toContainText("Ridgeway");
    await expect(cards(page).first()).toContainText("ridgeway.example");
    await expect(cards(page).first().getByRole("link")).toHaveCount(0);

    await page.reload();
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 clients shows the duplicate and unavailable company errors and keeps the form", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    const dialog = await openNewCompany(page);

    await fillCompany(dialog, "String", "");
    await dialog.getByRole("button", { name: createCompany.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      createCompany.errors.duplicate,
    );
    await expect(dialog).toBeVisible();

    await fillCompany(dialog, "Ridgeway", "unavailable.example");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: createCompany.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      createCompany.errors.unavailable,
    );
    await expect(dialog).toBeVisible();
    // The page behind a modal is hidden from the role tree.
    await expect(
      page.getByRole("article", { includeHidden: true }),
    ).toHaveCount(4);
  });

  test("v2 clients reaches the empty and unavailable states from the address", async ({
    page,
  }) => {
    await page.goto("/v2/clients?state=empty");
    await expect(page.getByText(productCompanies.empty.title)).toBeVisible();
    await expect(page.getByText(productRoles.empty.active.title)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(newRoleButton(page)).toBeEnabled();
    await page.getByRole("button", { name: "Draft 0" }).click();
    await expect(page.getByText(productRoles.empty.draft.title)).toBeVisible();
    await expect(page).toHaveURL("/v2/clients?view=draft&state=empty");

    await page.goto("/v2/clients?state=unavailable");
    await expect(
      page.getByRole("alert").filter({ hasText: clients.unavailable.title }),
    ).toBeVisible();
    await expect(newRoleButton(page)).toBeDisabled();
    await expect(newCompanyButton(page)).toBeDisabled();
    await page.getByRole("link", { name: clients.retry }).click();
    await expect(page).toHaveURL("/v2/clients");
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 clients shows a visible focus ring on the chips, the cards and the tabs", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await page.keyboard.press("Tab");

    for (const target of [
      companyRow(page).getByRole("button", { name: "String" }),
      roleRow(page).getByRole("button", { name: kit.allRoles }),
      cards(page).first().getByRole("link"),
      page.getByRole("button", { name: "Draft 1" }),
    ]) {
      await target.focus();
      await expect(target).toBeFocused();
      await expect(target).toHaveCSS("outline-style", "solid");
      await expect(target).toHaveCSS("outline-width", "2px");
    }
  });
});

test.describe("v2 clients on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 clients stacks the cards, wraps the chips and keeps the page from scrolling sideways", async ({
    page,
  }) => {
    await page.goto("/v2/clients");
    await expect(cards(page)).toHaveCount(4);

    const boxes = await Promise.all(
      [0, 1, 2, 3].map((index) => cards(page).nth(index).boundingBox()),
    );
    for (const box of boxes) expect(box?.x).toBe(boxes[0]?.x);
    await expectNoHorizontalOverflow(page);

    const chips = await companyRow(page)
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().y)),
      );
    expect(new Set(chips).size).toBeGreaterThan(1);
  });

  test("v2 clients fits one company and one role to the screen", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=string");
    await expect(cards(page)).toHaveCount(1);
    await expectNoHorizontalOverflow(page);

    await page.goto("/v2/clients?company=string&role=fe");
    const detail = page.getByRole("region", { name: "Founding Engineer" });
    await expect(detail).toBeVisible();
    const box = await detail.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await expectNoHorizontalOverflow(page);
  });

  test("v2 clients fits the New role and New company dialogs to the screen", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await newRoleButton(page).click();
    const roleDialog = page.getByRole("dialog", { name: createRole.title });
    await expect(roleDialog).toBeVisible();
    const roleBox = await roleDialog.boundingBox();
    expect(roleBox?.x).toBeGreaterThanOrEqual(0);
    expect((roleBox?.x ?? 0) + (roleBox?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(roleBox?.height).toBeLessThanOrEqual(844);
    await expect(
      roleDialog.getByRole("button", { name: createRole.submit }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(roleDialog).toBeHidden();

    const companyDialog = await openNewCompany(page);
    const companyBox = await companyDialog.boundingBox();
    expect(companyBox?.x).toBeGreaterThanOrEqual(0);
    expect((companyBox?.x ?? 0) + (companyBox?.width ?? 0)).toBeLessThanOrEqual(
      390,
    );
    await expect(
      companyDialog.getByRole("button", { name: createCompany.submit }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 clients at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      for (const [name, address] of [
        ["all companies", "/v2/clients"],
        ["one company", "/v2/clients?company=string"],
        ["one role", "/v2/clients?company=string&role=fe"],
      ] as const) {
        test(`v2 clients has no axe violations or sideways scroll for ${name} at ${viewport.label} in ${scheme}`, async ({
          page,
        }, testInfo) => {
          await page.goto(address);
          await expect(
            page.getByRole("heading", { level: 1, name: clients.title }),
          ).toBeVisible();
          if (scheme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/u);
          }

          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-clients-${name.replaceAll(" ", "-")}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-clients-${name.replaceAll(" ", "-")}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        });
      }

      test(`v2 clients has no axe violations with the New role dialog open at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/clients");
        await newRoleButton(page).click();
        await page
          .getByRole("button", { name: createRole.company.add })
          .click();
        await expect(
          page.getByRole("dialog", { name: createRole.title }),
        ).toBeVisible();
        await page.getByRole("button", { name: createRole.submit }).click();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-clients-role-modal-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-clients-role-modal-${viewport.label}-${scheme}`,
          { body: await page.screenshot(), contentType: "image/png" },
        );
      });

      test(`v2 clients has no axe violations with the New company dialog open at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/clients");
        const dialog = await openNewCompany(page);
        await dialog
          .getByRole("button", { name: createCompany.submit })
          .click();
        await expect(dialog.getByRole("alert")).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-clients-company-modal-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-clients-company-modal-${viewport.label}-${scheme}`,
          { body: await page.screenshot(), contentType: "image/png" },
        );
      });
    });
  }
}
