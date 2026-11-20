import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingSearchesFixture,
  personaPromptId,
  withPromptInactive,
  type AutonomousSourcingSearchesFixture,
} from "./autonomous-sourcing-cycle-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const searches = role.searches;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingSearchesFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingSearchesFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;

const searchesLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.searches });

function groupTitle(group: string, count: number): string {
  return searches.groupTitle
    .replace("{group}", group)
    .replace("{count, number, integer}", String(count));
}

/** Opens the Role on its Companies page, where the Searches tab is one click away. */
async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(searchesLink(page));
}

async function openSearches(page: Page, target: AutonomousSourcingRole) {
  await openCompanies(page, target);
  await searchesLink(page).click();
  await expect(page).toHaveURL(`${rolePath(target)}/searches`);
  await expect(searchesLink(page)).toHaveAttribute("aria-current", "page");
}

test.describe("the Searches section of a Role", () => {
  test("opens from the Role navigation and reads a persona in plain words", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSearches(page, fixture.personasRole);

    const ready = page.getByRole("region", {
      exact: true,
      name: groupTitle(searches.groups.ready, 1),
    });
    const company = ready.getByRole("listitem");
    await expect(
      company.getByRole("heading", {
        level: 3,
        name: fixture.readyCompany.name,
      }),
    ).toBeVisible();
    await expect(company.getByText(fixture.readyCompany.domain)).toBeVisible();
    await expect(
      company.getByText(
        `People who work at ${fixture.readyCompany.name} now.`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      company.getByText("Titles: Staff Engineer or Engineering Manager.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      company.getByText("Based in London or Manchester.", { exact: true }),
    ).toBeVisible();
    await expect(
      company.getByText("5 to 12 years of experience.", { exact: true }),
    ).toBeVisible();
    await expect(
      company.getByText("In the role for at least 12 months.", { exact: true }),
    ).toBeVisible();
    await expect(
      company.getByText("Why: Engineers who run payment systems at scale.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      company.getByText(/^Version 2 · Written by the persona agent · /u),
    ).toBeVisible();
    await expect(
      company.getByText("Reused from cycle 2.", { exact: true }),
    ).toBeVisible();
    await expect(company.getByRole("button")).toHaveCount(0);
    await expect(company.getByRole("textbox")).toHaveCount(0);
  });

  test("lists the company the cycle skipped with its reason and the one it never reached", async ({
    fixture,
    page,
  }) => {
    await openSearches(page, fixture.personasRole);

    const skipped = page.getByRole("region", {
      exact: true,
      name: groupTitle(searches.groups.skipped, 1),
    });
    await expect(
      skipped.getByRole("heading", {
        level: 3,
        name: fixture.skippedCompanyName,
      }),
    ).toBeVisible();
    await expect(
      skipped.getByText(searches.skipReasons.protected_attribute),
    ).toBeVisible();
    const notReached = page.getByRole("region", {
      exact: true,
      name: groupTitle(searches.groups.notReached, 1),
    });
    await expect(
      notReached.getByRole("heading", {
        level: 3,
        name: fixture.notReachedCompanyName,
      }),
    ).toBeVisible();
  });

  test("says the persona step is off while its prompt is not switched on", async ({
    fixture,
    page,
  }) => {
    await withPromptInactive(personaPromptId, async () => {
      await openSearches(page, fixture.personasRole);

      await expect(page.getByText(searches.promptOff)).toBeVisible();
    });
  });

  test("does not say the persona step is off now its prompt is switched on", async ({
    fixture,
    page,
  }) => {
    await openSearches(page, fixture.personasRole);

    await expect(
      page.getByRole("heading", {
        level: 3,
        name: fixture.readyCompany.name,
      }),
    ).toBeVisible();
    await expect(page.getByText(searches.promptOff)).toHaveCount(0);
  });

  test("shows a cycle that ended before the step was switched on as not available, with nothing spent", async ({
    fixture,
    page,
  }) => {
    await withPromptInactive(personaPromptId, async () => {
      await openCompanies(page, fixture.notAvailableRole);

      await expect(
        page
          .getByRole("status")
          .getByText(role.cycle.stopped.persona_prompt_unavailable),
      ).toBeVisible();
      await expect(
        page.getByText(role.cycle.cost.replace("{cost, number, usd}", "$0.00")),
      ).toBeVisible();

      await searchesLink(page).click();

      await expect(page).toHaveURL(
        `${rolePath(fixture.notAvailableRole)}/searches`,
      );
      await expect(
        page.getByText(searches.empty.unavailable.title, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(searches.empty.unavailable.description, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText(searches.promptOff)).toBeVisible();
    });
  });

  test("says no searches yet for a Role that never ran a cycle", async ({
    fixture,
    page,
  }) => {
    await openSearches(page, fixture.noCycleRole);

    await expect(
      page.getByText(searches.empty.none.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(searches.empty.none.description, { exact: true }),
    ).toBeVisible();
  });

  test("fits a phone and has no accessibility violations", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openSearches(page, fixture.personasRole);
    await expect(
      page.getByRole("region", {
        exact: true,
        name: groupTitle(searches.groups.ready, 1),
      }),
    ).toBeVisible();

    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-searches-phone",
      page,
      testInfo,
    });
  });

  test("has no accessibility violations on the empty state at desktop width", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSearches(page, fixture.notAvailableRole);
    await expect(
      page.getByText(searches.empty.unavailable.title, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-searches-empty",
      page,
      testInfo,
    });
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("has no accessibility violations", async ({
      fixture,
      page,
    }, testInfo) => {
      await openSearches(page, fixture.personasRole);
      await expect(
        page.getByRole("region", {
          exact: true,
          name: groupTitle(searches.groups.ready, 1),
        }),
      ).toBeVisible();

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-searches-dark",
        page,
        testInfo,
      });
    });
  });
});
