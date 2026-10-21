import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  bulkRoleCandidateSeeds,
  createRoleCandidatesFixture,
  type RoleCandidateSeed,
} from "./role-candidates-fixture";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

const candidates = englishMessages.Product.Role.candidates;
const states = candidates.states;
const table = candidates.table;

function allChip(count: number): string {
  return candidates.filters.all.replace("{count, number}", String(count));
}

function stateChip(label: string, count: number): string {
  return candidates.filters.state
    .replace("{state}", label)
    .replace("{count, number}", String(count));
}

function showing(count: number, total: number): string {
  return table.showingOf
    .replace("{count, number}", String(count))
    .replace("{total, number}", String(total));
}

async function pipelineRegion(page: Page) {
  return waitForLandmark(
    page.getByRole("region", { exact: true, name: table.title }),
  );
}

async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

const pipelineSeeds: readonly RoleCandidateSeed[] = [
  {
    ageMinutes: 5,
    company: "Northwind",
    name: "Ada Surfaced",
    score: 71.2,
    state: "surfaced",
    tier: 2,
    title: "Staff Engineer",
  },
  {
    ageMinutes: 10,
    company: "Contoso",
    linkedinOnly: true,
    name: "Bea Approved",
    score: 88,
    state: "cpl_approved",
    tier: 1,
    title: "Designer",
  },
  {
    ageMinutes: 20,
    name: "Cy Unscored",
    state: "cpl_approved",
  },
  {
    ageMinutes: 30,
    company: "Fabrikam",
    name: "Di Sequence",
    score: 64,
    state: "in_sequence",
    tier: 2,
  },
  {
    ageMinutes: 40,
    name: "Ed Hired",
    score: 93.5,
    state: "hired",
    tier: 1,
    title: "Director",
  },
  {
    ageMinutes: 50,
    company: "Adventure Works",
    name: "Flo Replied",
    score: 77,
    state: "replied",
    tier: 2,
    title: "Manager",
  },
];

test.describe("the Candidates tab pipeline", () => {
  test("lists the Role's pipeline, filters through the address and survives a reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      pipelineSeeds,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);
    const pipeline = region.getByRole("table", { name: table.caption });

    // Newest state change first, with what the table promises per row.
    await expect(pipeline.getByRole("row")).toHaveCount(
      pipelineSeeds.length + 1,
    );
    for (const [index, seed] of pipelineSeeds.entries()) {
      await expect(pipeline.getByRole("row").nth(index + 1)).toContainText(
        seed.name,
      );
    }
    const approved = pipeline.getByRole("row", { name: /Bea Approved/u });
    await expect(approved.getByText("Contoso · Designer")).toBeVisible();
    await expect(approved.getByText("88 · Tier 1")).toBeVisible();
    await expect(
      approved.getByText(states.cplApproved, { exact: true }),
    ).toBeVisible();
    await expect(
      approved.getByText(candidates.delivery.linkedinOnly),
    ).toBeVisible();
    const unscored = pipeline.getByRole("row", { name: /Cy Unscored/u });
    await expect(unscored.getByText(table.notScored)).toBeVisible();
    await expect(unscored.getByText(table.unknownCompanyRole)).toBeVisible();
    await expect(
      pipeline
        .getByRole("row", { name: /Ada Surfaced/u })
        .getByText(candidates.delivery.linkedinOnly),
    ).toHaveCount(0);
    await expect(region.getByText(showing(6, 6))).toBeVisible();

    // Chip counts are the Role's counts.
    const chips = region.getByRole("group", { name: candidates.filters.label });
    await expect(
      chips.getByRole("button", { name: allChip(6) }),
    ).toHaveAttribute("aria-pressed", "true");
    for (const [label, count] of [
      [states.surfaced, 1],
      [states.cplApproved, 2],
      [states.inSequence, 1],
      [states.replied, 1],
      [states.submitted, 0],
      [states.clientApproved, 0],
    ] as const) {
      await expect(
        chips.getByRole("button", { name: stateChip(label, count) }),
      ).toBeVisible();
    }
    await attachScreenshot(page, testInfo, "role-candidates-desktop");

    // A chip puts the filter in the address and narrows the rows.
    await chips
      .getByRole("button", { name: stateChip(states.cplApproved, 2) })
      .click();
    await expect(page).toHaveURL(/\/candidates\?state=cpl_approved$/u);
    await expect(pipeline.getByRole("row")).toHaveCount(3);
    await expect(pipeline).toContainText("Bea Approved");
    await expect(pipeline).toContainText("Cy Unscored");
    await expect(pipeline).not.toContainText("Ada Surfaced");
    await expect(region.getByText(showing(2, 2))).toBeVisible();
    await expect(
      chips.getByRole("button", { name: stateChip(states.cplApproved, 2) }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      chips.getByRole("button", { name: allChip(6) }),
    ).toHaveAttribute("aria-pressed", "false");

    // The filter survives a reload.
    await page.reload();
    const reloaded = await pipelineRegion(page);
    await expect(
      reloaded.getByRole("table", { name: table.caption }).getByRole("row"),
    ).toHaveCount(3);
    await expect(
      reloaded
        .getByRole("group", { name: candidates.filters.label })
        .getByRole("button", { name: stateChip(states.cplApproved, 2) }),
    ).toHaveAttribute("aria-pressed", "true");

    // A state outside the chips is chosen from the menu.
    const more = reloaded.getByRole("combobox", {
      name: candidates.filters.moreLabel,
    });
    await more.click();
    await page
      .getByRole("option", { name: stateChip(states.hired, 1) })
      .click();
    await expect(page).toHaveURL(/\/candidates\?state=hired$/u);
    await expect(
      reloaded.getByRole("table", { name: table.caption }),
    ).toContainText("Ed Hired");
    await expect(more).toContainText(stateChip(states.hired, 1));

    // A state nobody is in says so, and the way back clears the address.
    await reloaded
      .getByRole("button", { name: stateChip(states.submitted, 0) })
      .click();
    await expect(page).toHaveURL(/\/candidates\?state=submitted$/u);
    await expect(reloaded.getByText(table.emptyTitle)).toBeVisible();
    await reloaded.getByRole("link", { name: table.clearFilter }).click();
    await expect(page).toHaveURL(/\/candidates$/u);
    await expect(
      reloaded.getByRole("button", { name: allChip(6) }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      reloaded.getByRole("table", { name: table.caption }).getByRole("row"),
    ).toHaveCount(pipelineSeeds.length + 1);

    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-desktop-light-axe-results",
      page,
      testInfo,
    });
  });

  test("keeps the pipeline readable on a phone", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      pipelineSeeds,
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);

    await expect(
      region.getByRole("table", { name: table.caption }),
    ).toContainText("Ada Surfaced");
    await expect(
      region.getByRole("button", { name: allChip(6) }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await attachScreenshot(page, testInfo, "role-candidates-phone");
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-phone-light-axe-results",
      page,
      testInfo,
    });
  });

  test("shows a Role with no candidates as empty at both widths", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const role = await createStoredRoleFixture(syntheticSession.ids.memberId);

    for (const [label, width] of [
      ["desktop", 1280],
      ["phone", 320],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/roles/${role.roleId}/candidates`);
      const region = await pipelineRegion(page);

      await expect(
        region.getByRole("button", { name: allChip(0) }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(region.getByText(table.emptyAllTitle)).toBeVisible();
      await expect(region.getByText(showing(0, 0))).toBeVisible();
      await expect(
        region.getByRole("link", { name: table.clearFilter }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await attachScreenshot(page, testInfo, `role-candidates-empty-${label}`);
      await expectNoAccessibilityViolations({
        attachmentName: `role-candidates-empty-${label}-light-axe-results`,
        page,
        testInfo,
      });
    }
  });

  test("pages through more than fifty candidates in the address", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      bulkRoleCandidateSeeds(55, "Paged Candidate"),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);
    const pipeline = region.getByRole("table", { name: table.caption });

    await expect(pipeline.getByRole("row")).toHaveCount(51);
    await expect(region.getByText(showing(50, 55))).toBeVisible();
    await expect(pipeline).toContainText("Paged Candidate 01");
    await expect(pipeline).not.toContainText("Paged Candidate 51");
    const pages = region.getByRole("navigation", {
      name: candidates.pagination.label,
    });
    await expect(pages.getByText("Page 1 of 2")).toBeVisible();
    await attachScreenshot(page, testInfo, "role-candidates-page-one");

    await pages.getByRole("link", { name: candidates.pagination.next }).click();
    await expect(page).toHaveURL(/\/candidates\?candidatesPage=2$/u);
    await expect(pipeline.getByRole("row")).toHaveCount(6);
    await expect(region.getByText(showing(5, 55))).toBeVisible();
    await expect(pipeline).toContainText("Paged Candidate 51");
    await expect(pipeline).toContainText("Paged Candidate 55");
    await expect(
      pages.getByRole("link", { name: candidates.pagination.next }),
    ).toHaveAttribute("aria-disabled", "true");

    // A page that is not a page falls back to the first; one past the end
    // lands on the last.
    await page.goto(`/roles/${fixture.roleId}/candidates?candidatesPage=0`);
    await expect(
      (await pipelineRegion(page)).getByText(showing(50, 55)),
    ).toBeVisible();
    await page.goto(`/roles/${fixture.roleId}/candidates?candidatesPage=9`);
    await expect(
      (await pipelineRegion(page)).getByText(showing(5, 55)),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-paged-light-axe-results",
      page,
      testInfo,
    });
  });
});
