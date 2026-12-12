import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  bulkRoleCandidateSeeds,
  createRoleCandidatesFixture,
  SYNTHETIC_REASON,
  type RoleCandidateSeed,
} from "./role-candidates-fixture";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

const candidates = englishMessages.Product.Role.candidates;
const states = candidates.states;
const table = candidates.table;
const detail = candidates.detail;
const candidateCard = englishMessages.Product.Role.sourcing.candidateCard;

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

const detailSeeds: readonly RoleCandidateSeed[] = [
  {
    ageMinutes: 5,
    company: "Northwind",
    headline: "Builds distributed systems",
    memberMovedTo: "cpl_approved",
    name: "Dee Detail",
    profile: {
      employment: {
        current: [
          {
            employerName: "Northwind",
            startDate: { precision: "month", value: "2024-03" },
            title: "Staff Engineer",
          },
        ],
        past: [
          {
            employerName: "Northwind",
            endDate: { precision: "month", value: "2024-03" },
            startDate: { precision: "month", value: "2021-01" },
            title: "Senior Engineer",
          },
          {
            employerName: "Contoso",
            endDate: { precision: "month", value: "2021-01" },
            startDate: { precision: "month", value: "2018-06" },
            title: "Engineer",
          },
        ],
      },
      linkedinUrl: "https://www.linkedin.com/in/dee-detail",
      location: "Austin, Texas, United States",
      schools: [
        {
          degree: "Bachelor of Science",
          endDate: { precision: "year", value: "2018" },
          name: "Baruch College",
          startDate: { precision: "year", value: "2014" },
        },
      ],
    },
    score: 91,
    state: "in_sequence",
    tier: 1,
    title: "Staff Engineer",
  },
  {
    ageMinutes: 10,
    company: "Fabrikam",
    name: "Rex Rejected",
    state: "rejected_by_client",
    title: "Manager",
  },
];

test.describe("the candidate details slide-over", () => {
  test("opens a candidate's details in a slide-over and keeps them in the address", async ({
    member,
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      detailSeeds,
    );
    const other = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      [{ ageMinutes: 1, name: "Olive Elsewhere", state: "surfaced" }],
    );
    const dee = fixture.candidates[0];
    const rex = fixture.candidates[1];
    const elsewhere = other.candidates[0];
    if (dee === undefined || rex === undefined || elsewhere === undefined) {
      throw new Error("The detail fixture lost a candidate.");
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);

    // The name is a button that opens a dialog titled with it.
    const nameButton = region.getByRole("button", { name: "Dee Detail" });
    await expect(nameButton).toHaveAttribute("aria-haspopup", "dialog");
    await nameButton.click();
    const dialog = page.getByRole("dialog", { name: "Dee Detail" });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/candidates\\?candidate=${dee.candidacyId}$`, "u"),
    );
    await expect(
      // The open modal hides the page behind it from the role tree.
      page.getByRole("row", { includeHidden: true, name: /Dee Detail/u }),
    ).toHaveAttribute("data-state", "selected");

    // Header: the state, the tier and score, and the saved profile's links.
    await expect(dialog.getByText("Builds distributed systems")).toBeVisible();
    await expect(
      dialog.getByText(states.inSequence, { exact: true }).first(),
    ).toBeVisible();
    await expect(dialog.getByText("91 · Tier 1")).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "LinkedIn profile for Dee Detail" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/dee-detail");
    await expect(
      dialog.getByText("Austin, Texas, United States"),
    ).toBeVisible();

    // Pipeline: the ordered stages with the current one marked.
    const steps = dialog.getByRole("list", {
      name: detail.pipeline.stagesLabel,
    });
    await expect(steps.getByRole("listitem")).toHaveCount(12);
    await expect(
      steps.getByRole("listitem").filter({ hasText: states.inSequence }),
    ).toContainText(detail.pipeline.marker.current);
    await expect(
      steps.getByRole("listitem").filter({ hasText: states.surfaced }),
    ).toContainText(detail.pipeline.marker.done);
    await expect(
      steps.getByRole("listitem").filter({ hasText: states.hired }),
    ).toContainText(detail.pipeline.marker.upcoming);
    await expect(
      dialog.getByText(new RegExp(`^${states.inSequence} since `, "u")),
    ).toBeVisible();

    // History: newest first, the Member's name on their change only, and the
    // note they gave never shown.
    const history = dialog
      .getByRole("heading", { name: detail.history.title })
      .locator("xpath=following-sibling::ul");
    const lines = history.getByRole("listitem");
    await expect(lines).toHaveCount(4);
    await expect(lines.first()).toContainText(states.inSequence);
    await expect(lines.nth(2)).toContainText(states.cplApproved);
    await expect(lines.nth(2)).toContainText(member.displayName);
    await expect(lines.last()).toContainText(states.surfaced);
    await expect(lines.last()).toContainText(detail.history.actor.system);
    await expect(dialog.getByText(SYNTHETIC_REASON)).toHaveCount(0);

    // Experience grouped by employer, and education.
    await expect(
      dialog.getByRole("heading", { name: candidateCard.experience }),
    ).toBeVisible();
    await expect(dialog.getByText("Northwind", { exact: true })).toHaveCount(1);
    await expect(dialog.getByText("Contoso", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/Mar 2024 → Now/u)).toBeVisible();
    await expect(dialog.getByText(/Jan 2021 → Mar 2024/u)).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: candidateCard.education }),
    ).toBeVisible();
    await expect(dialog.getByText("Baruch College")).toBeVisible();
    await expect(dialog.getByText("Bachelor of Science")).toBeVisible();
    await attachScreenshot(page, testInfo, "role-candidate-detail-desktop");
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidate-detail-desktop-light-axe-results",
      page,
      testInfo,
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await attachScreenshot(page, testInfo, "role-candidate-detail-dark");
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidate-detail-desktop-dark-axe-results",
      page,
      testInfo,
    });
    await page.emulateMedia({ colorScheme: "light" });

    // The address reopens the same details after a reload.
    await page.reload();
    const reopened = page.getByRole("dialog", { name: "Dee Detail" });
    await expect(reopened).toBeVisible();
    await expect(
      reopened.getByRole("heading", { name: detail.pipeline.title }),
    ).toBeVisible();

    // Escape closes it, clears the candidate from the address and puts focus
    // back on the name.
    await page.keyboard.press("Escape");
    await expect(reopened).toBeHidden();
    await expect(page).toHaveURL(/\/candidates$/u);
    await expect(
      (await pipelineRegion(page)).getByRole("button", { name: "Dee Detail" }),
    ).toBeFocused();

    // A candidate who ended: the path stops where they left it, and with no
    // saved profile the pipeline still draws.
    await page.getByRole("button", { name: "Rex Rejected" }).click();
    const ended = page.getByRole("dialog", { name: "Rex Rejected" });
    const endedSteps = ended.getByRole("list", {
      name: detail.pipeline.stagesLabel,
    });
    await expect(endedSteps.getByRole("listitem").last()).toContainText(
      `${detail.pipeline.marker.ended}${states.rejectedByClient}`,
    );
    await expect(endedSteps.getByText(states.hired)).toHaveCount(0);
    await expect(
      ended.getByText(candidateCard.profileUnavailable),
    ).toBeVisible();
    await expect(
      ended.getByRole("heading", { name: candidateCard.education }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(ended).toBeHidden();

    // A candidacy of another Role is never shown through this one.
    await page.goto(
      `/roles/${fixture.roleId}/candidates?candidate=${elsewhere.candidacyId}`,
    );
    const refused = page.getByRole("dialog", { name: detail.title });
    await expect(refused.getByText(detail.notFound)).toBeVisible();
    await expect(refused.getByText("Olive Elsewhere")).toHaveCount(0);
    await expect(
      refused.getByRole("button", { name: detail.unavailable.retry }),
    ).toHaveCount(0);

    // Nothing on the page opened it, so closing returns focus to the table's
    // heading rather than the top of the document.
    await page.keyboard.press("Escape");
    await expect(refused).toBeHidden();
    await expect(
      page.locator("[data-slot='card-title']", { hasText: table.title }),
    ).toBeFocused();
  });

  for (const width of [320, 390] as const) {
    test(`fits a ${width}px phone without sideways scrolling`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const fixture = await createRoleCandidatesFixture(
        syntheticSession.ids.memberId,
        detailSeeds,
      );
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/roles/${fixture.roleId}/candidates`);
      await (
        await pipelineRegion(page)
      )
        .getByRole("button", { name: "Dee Detail" })
        .click();
      const dialog = page.getByRole("dialog", { name: "Dee Detail" });
      await expect(
        dialog.getByRole("heading", { name: detail.pipeline.title }),
      ).toBeVisible();

      await expectNoHorizontalOverflow(page);
      const sheet = await dialog.evaluate((node) => ({
        clientWidth: node.clientWidth,
        outerWidth: node.getBoundingClientRect().width,
        scrollWidth: node.scrollWidth,
      }));
      expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth + 1);
      expect(sheet.outerWidth).toBe(width);
      await attachScreenshot(page, testInfo, `role-candidate-detail-${width}`);
      await expectNoAccessibilityViolations({
        attachmentName: `role-candidate-detail-${width}-light-axe-results`,
        page,
        testInfo,
      });
    });
  }

  test("does not slide in for a Member who prefers reduced motion", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      detailSeeds,
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    await (
      await pipelineRegion(page)
    )
      .getByRole("button", { name: "Dee Detail" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Dee Detail" });
    await expect(dialog).toBeVisible();

    await expect(dialog).toHaveCSS("transition-property", "none");
  });
});

const foundBySeeds: readonly RoleCandidateSeed[] = [
  {
    ageMinutes: 5,
    company: "Northwind",
    foundBy: { title: "SDRs from competitors" },
    name: "Fay Found",
    state: "surfaced",
    title: "Account Executive",
  },
  {
    ageMinutes: 10,
    foundBy: { source: "linkedin_url_import", title: null },
    name: "Gus Imported",
    state: "surfaced",
  },
  {
    ageMinutes: 15,
    foundBy: { title: null },
    name: "Hal Untitled",
    state: "surfaced",
  },
  {
    ageMinutes: 20,
    foundBy: { source: "candidate_csv", title: "Spreadsheet chat" },
    name: "Ivy Spreadsheet",
    state: "surfaced",
  },
  { ageMinutes: 25, name: "Jon Nowhere", state: "surfaced" },
];

const faviconServiceUrl = "https://www.google.com/s2/favicons**";
const faviconPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const logoSeeds: readonly RoleCandidateSeed[] = [
  {
    ageMinutes: 5,
    company: "Zenith Works",
    name: "Gia Logo",
    profile: {
      employment: {
        current: [
          {
            employerDomain: "zenith.example",
            employerName: "Zenith Works",
            startDate: { precision: "month", value: "2024-03" },
            title: "Staff Engineer",
          },
        ],
        past: [
          {
            employerName: "Contoso",
            endDate: { precision: "month", value: "2024-03" },
            startDate: { precision: "month", value: "2018-06" },
            title: "Engineer",
          },
        ],
      },
    },
    state: "surfaced",
    title: "Staff Engineer",
  },
];

test.describe("the employer logos in a candidate's experience", () => {
  async function openLogoCandidate(
    page: Page,
    memberId: string,
  ): Promise<Locator> {
    const fixture = await createRoleCandidatesFixture(memberId, logoSeeds);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);
    await region.getByRole("button", { name: "Gia Logo" }).click();
    const dialog = page.getByRole("dialog", { name: "Gia Logo" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: candidateCard.experience }),
    ).toBeVisible();
    return dialog;
  }

  test("draws an employer's icon from the favicon service by its domain", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const requested: string[] = [];
    await page.route(faviconServiceUrl, async (route) => {
      requested.push(route.request().url());
      await route.fulfill({
        body: faviconPng,
        contentType: "image/png",
        status: 200,
      });
    });

    const dialog = await openLogoCandidate(page, syntheticSession.ids.memberId);

    const logo = dialog.locator(
      "img[src*='s2/favicons?domain=zenith.example']",
    );
    await expect(logo).toHaveCount(1);
    // The img is in the page before its request settles; the icon is drawn
    // once it reports loaded.
    await expect(logo).toHaveAttribute("data-status", "loaded");
    await expect(logo).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(logo).toHaveAttribute("alt", "");
    // The employer with no stored domain asks the service for nothing.
    expect(requested.length).toBeGreaterThan(0);
    for (const url of requested) {
      expect(new URL(url).searchParams.get("domain")).toBe("zenith.example");
    }
    await attachScreenshot(page, testInfo, "role-candidate-employer-logo");
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidate-employer-logo-axe-results",
      page,
      testInfo,
    });
  });

  test("keeps the initials when the favicon service has no icon", async ({
    page,
    syntheticSession,
  }) => {
    const requested: string[] = [];
    await page.route(faviconServiceUrl, async (route) => {
      requested.push(route.request().url());
      await route.fulfill({ status: 404 });
    });

    const dialog = await openLogoCandidate(page, syntheticSession.ids.memberId);

    await expect.poll(() => requested.length).toBeGreaterThan(0);
    for (const url of requested) {
      expect(new URL(url).searchParams.get("domain")).toBe("zenith.example");
    }
    await expect(dialog.getByText("ZW", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText("Zenith Works", { exact: true }),
    ).toBeVisible();
    await expect(dialog.locator("img[src*='s2/favicons']")).toHaveCount(0);
  });
});

test.describe("the Found by column", () => {
  test("names the chat that found each candidate and links to it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      foundBySeeds,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);
    const pipeline = region.getByRole("table", { name: table.caption });

    await expect(
      pipeline.getByRole("columnheader", { name: candidates.foundBy.column }),
    ).toBeVisible();
    const found = pipeline.getByRole("row", { name: /Fay Found/u });
    await expect(found.getByText("SDRs from competitors")).toBeVisible();
    await expect(found.getByRole("link")).toHaveCount(0);
    const untitled = pipeline.getByRole("row", { name: /Hal Untitled/u });
    await expect(
      untitled.getByText(
        englishMessages.Product.Role.sourcing.threads.untitled,
      ),
    ).toBeVisible();
    await expect(untitled.getByRole("link")).toHaveCount(0);
    const imported = pipeline.getByRole("row", { name: /Gus Imported/u });
    await expect(
      imported.getByText(candidates.foundBy.import, { exact: true }),
    ).toBeVisible();
    await expect(imported.getByRole("link")).toHaveCount(0);
    for (const name of [/Ivy Spreadsheet/u, /Jon Nowhere/u]) {
      const row = pipeline.getByRole("row", { name });
      await expect(row.getByText(candidates.foundBy.none)).toBeVisible();
      await expect(row.getByRole("link")).toHaveCount(0);
    }
    await attachScreenshot(page, testInfo, "role-candidates-found-by-desktop");

    // The slide-over repeats the line, from the row and then from the detail.
    await region.getByRole("button", { name: "Fay Found" }).click();
    const dialog = page.getByRole("dialog", { name: "Fay Found" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(candidates.foundBy.column)).toBeVisible();
    await expect(dialog.getByText("SDRs from competitors")).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: detail.pipeline.title }),
    ).toBeVisible();
    await expect(dialog.getByText("SDRs from competitors")).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "SDRs from competitors" }),
    ).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-found-by-sheet-light-axe-results",
      page,
      testInfo,
    });
  });

  test("fits a 390px phone without sideways scrolling or accessibility violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      foundBySeeds,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);

    await expect(
      region.getByText("SDRs from competitors").first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await attachScreenshot(page, testInfo, "role-candidates-found-by-phone");
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-found-by-phone-light-axe-results",
      page,
      testInfo,
    });

    await region.getByRole("button", { name: "Fay Found" }).click();
    const dialog = page.getByRole("dialog", { name: "Fay Found" });
    await expect(dialog.getByText("SDRs from competitors")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "role-candidates-found-by-phone-sheet-light-axe-results",
      page,
      testInfo,
    });
  });
});

const originSeeds: readonly RoleCandidateSeed[] = [
  {
    ageMinutes: 5,
    company: "Northwind",
    name: "Ava Autonomous",
    origin: "autonomous_sourcing",
    score: 88,
    state: "cpl_approved",
    tier: 1,
    title: "Head of Growth",
  },
  {
    ageMinutes: 10,
    company: "Contoso",
    name: "Pat Plain",
    score: 64,
    state: "cpl_approved",
    tier: 2,
    title: "Growth Lead",
  },
];

test.describe("the Autonomously sourced tag", () => {
  test("tags the autonomous candidate in the table and the slide-over, and no other", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      originSeeds,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await pipelineRegion(page);
    const pipeline = region.getByRole("table", { name: table.caption });

    const autonomous = pipeline.getByRole("row", { name: /Ava Autonomous/u });
    await expect(
      autonomous.getByText(candidates.origin.autonomousSourcing, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      autonomous.getByText(candidates.foundBy.none, { exact: true }),
    ).toHaveCount(0);
    const plain = pipeline.getByRole("row", { name: /Pat Plain/u });
    await expect(
      plain.getByText(candidates.origin.autonomousSourcing, { exact: true }),
    ).toHaveCount(0);
    await expect(
      plain.getByText(candidates.foundBy.none, { exact: true }),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, "role-candidates-origin-desktop");

    await region.getByRole("button", { name: "Ava Autonomous" }).click();
    const dialog = page.getByRole("dialog", { name: "Ava Autonomous" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: detail.pipeline.title }),
    ).toBeVisible();
    await expect(
      dialog.getByText(candidates.origin.autonomousSourcing, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(candidates.foundBy.none, { exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await region.getByRole("button", { name: "Pat Plain" }).click();
    const plainDialog = page.getByRole("dialog", { name: "Pat Plain" });
    await expect(
      plainDialog.getByRole("heading", { name: detail.pipeline.title }),
    ).toBeVisible();
    await expect(
      plainDialog.getByText(candidates.origin.autonomousSourcing, {
        exact: true,
      }),
    ).toHaveCount(0);
  });

  test("fits a phone without sideways scrolling or accessibility violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      originSeeds,
    );
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/roles/${fixture.roleId}/candidates`);
      const region = await pipelineRegion(page);

      await expect(
        region
          .getByText(candidates.origin.autonomousSourcing, { exact: true })
          .first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await attachScreenshot(page, testInfo, `role-candidates-origin-${width}`);
      await expectNoAccessibilityViolations({
        attachmentName: `role-candidates-origin-${width}-light-axe-results`,
        page,
        testInfo,
      });

      await region.getByRole("button", { name: "Ava Autonomous" }).click();
      const dialog = page.getByRole("dialog", { name: "Ava Autonomous" });
      await expect(
        dialog.getByText(candidates.origin.autonomousSourcing, { exact: true }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `role-candidates-origin-${width}-sheet-light-axe-results`,
        page,
        testInfo,
      });
    }
  });
});
