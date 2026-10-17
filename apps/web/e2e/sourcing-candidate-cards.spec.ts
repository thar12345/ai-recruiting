import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import {
  approvalTags,
  holdDecisionPosts,
  nextDecisionResponse,
  openApprovalDialog,
  rejectCandidate,
  submitApproval,
} from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  approvedStatus,
  candidateDetail,
  candidateItem,
  expectReviewProgress,
  openReviewStep,
  rejectedStatus,
  reviewCandidateList,
  switchReviewView,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  readCandidateApprovalFootprint,
  readCandidateRejectionFootprint,
  readNewestApprovalFeedback,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const approveDialog = decision.approveDialog;
const rejection = englishMessages.Product.rejection;
const view = sourcing.results.view;
const card = sourcing.candidateCard;

const oneFilterSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/** Seeds an approved strategy and lands on the Sourcing tab through the real
 * F5 approval control, so Run starts enabled. */
async function seedApprovedRole(
  page: Page,
  roleId: string,
  memberId: string,
  spec: unknown = oneFilterSpec,
  criteriaDisplayText = "No ranking criteria yet.",
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    spec,
    "Current title includes Founding Account Executive",
    criteriaDisplayText,
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
  expect((await actionResponse).ok()).toBe(true);
}

function candidateCard(page: Page, name: string): Locator {
  return page.getByRole("article", { name, exact: true });
}

/** The employer headings of a card's experience section, in order. */
function employerLines(page: Page, article: Locator): Locator {
  return article
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: card.experience, exact: true }),
    })
    .locator("p.font-medium");
}

async function routeFixturePhotos(page: Page): Promise<void> {
  await page.route("https://images.example.test/**", (route) =>
    route.request().url().endsWith("/broken.jpg")
      ? route.abort()
      : route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#96704f"/></svg>',
        }),
  );
}

const ripplingLogo = "https://rippling.example/favicon.ico";
const pingIdentityLogo = "https://pingidentity.example/favicon.ico";

type LogoRequest = Readonly<{ referrer: string | null; url: string }>;

/** Employer favicons load straight from each domain. Rippling's answers with a
 * small image and Ping Identity's fails, so its initials must stay. Returns
 * every request seen, with the Referer it carried. */
async function routeEmployerLogos(page: Page): Promise<LogoRequest[]> {
  const requests: LogoRequest[] = [];
  await page.route("https://*.example/favicon.ico", async (route) => {
    const url = route.request().url();
    requests.push({
      referrer: (await route.request().headerValue("referer")) ?? null,
      url,
    });
    if (url === ripplingLogo) {
      await route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#4f6f96"/></svg>',
      });
    } else {
      await route.abort();
    }
  });
  return requests;
}

function month(value: string) {
  return { precision: "month", value } as const;
}

const river: SourcingRunResultFixtureRow = {
  currentCompanyName: "Rippling",
  currentTitle: "Senior Sales Development Representative",
  employment: {
    current: [
      {
        employerDomain: "rippling.example",
        employerName: "Rippling",
        endDate: null,
        startDate: month("2025-10"),
        title: "Senior Sales Development Representative",
      },
    ],
    past: [
      {
        employerDomain: "rippling.example",
        employerName: "Rippling",
        endDate: month("2025-10"),
        startDate: month("2024-07"),
        title: "Sales Development Representative",
      },
      {
        employerDomain: "pingidentity.example",
        employerName: "Ping Identity",
        endDate: month("2023-11"),
        startDate: month("2022-04"),
        title: "Associate Account Manager",
      },
      {
        employerDomain: "pingidentity.example",
        employerName: "Ping Identity",
        endDate: month("2022-04"),
        startDate: month("2021-09"),
        title: "Outbound Sales Development Representative",
      },
      {
        employerDomain: "pingidentity.example",
        employerName: "Ping Identity",
        endDate: month("2021-09"),
        startDate: month("2021-06"),
        title: "Inbound Sales Development Representative",
      },
    ],
  },
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: "New York, New York, United States",
  photoUrl: "https://images.example.test/river.jpg",
  profileSchemaVersion: 4,
  providerRank: 1,
  schools: [
    {
      degree: "Bachelor of Arts - BA",
      endDate: { precision: "year", value: "2021" },
      name: "Baruch College",
      startDate: { precision: "year", value: "2017" },
    },
  ],
};

const casey: SourcingRunResultFixtureRow = {
  currentCompanyName: "Ping Identity",
  currentTitle: "Account Executive",
  employment: {
    current: [
      {
        employerName: "Ping Identity",
        endDate: null,
        startDate: month("2024-02"),
        title: "Account Executive",
      },
    ],
    past: [
      {
        employerName: "Rippling",
        endDate: month("2024-01"),
        startDate: month("2023-01"),
        title: "SDR",
      },
      {
        employerName: "Ping Identity",
        endDate: month("2022-12"),
        startDate: month("2021-01"),
        title: "BDR",
      },
    ],
  },
  fullName: "Casey Returns",
  linkedinUrl: "https://www.linkedin.com/in/casey-returns",
  photoUrl: "https://images.example.test/broken.jpg",
  profileSchemaVersion: 4,
  providerRank: 2,
  schools: [],
};

const older: SourcingRunResultFixtureRow = {
  fullName: "Older Snapshot",
  linkedinUrl: "https://www.linkedin.com/in/older-snapshot",
  profileSchemaVersion: 1,
  providerRank: 3,
};

function plain(rank: number): SourcingRunResultFixtureRow {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Founding AE",
    fullName: `Candidate ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/candidate-${rank}`,
    profileSchemaVersion: 4,
    providerRank: rank,
  };
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** A picked tag must stand out from the dialog behind it and from the tags
 * left unpicked, in its fill and its border (PRO-450). */
async function expectPickedTagStandsOut(
  dialog: Locator,
  picked: Locator,
  unpicked: Locator,
): Promise<void> {
  await expect(picked).toHaveAttribute("aria-pressed", "true");
  await expect(unpicked).toHaveAttribute("aria-pressed", "false");
  const colours = (element: Locator) =>
    element.evaluate((node) => {
      const style = window.getComputedStyle(node);
      return { fill: style.backgroundColor, border: style.borderTopColor };
    });
  const behind = await colours(dialog);
  const plainTag = await colours(unpicked);
  await expect
    .poll(async () => {
      const tag = await colours(picked);
      return tag.fill !== behind.fill && tag.border !== plainTag.border;
    })
    .toBe(true);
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

/** One of the header toggle's two links. */
function viewLink(page: Page, which: "cards" | "focus"): Locator {
  return page
    .getByRole("group", { name: view.label, exact: true })
    .getByRole("link", {
      name: which === "cards" ? view.cards : view.focus,
      exact: true,
    });
}

function cardsUrl(roleId: string, runId?: string): string {
  const params = new URLSearchParams();
  if (runId !== undefined) params.set("run", runId);
  params.set("resultsView", "cards");
  return `/roles/${roleId}/sourcing?${params.toString()}`;
}

test.describe("the Sourcing tab's card view", () => {
  test("renders the page as cards and carries the view in every link", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      river,
      casey,
      older,
      ...Array.from({ length: 24 }, (_, index) => plain(index + 4)),
    ]);
    await routeFixturePhotos(page);
    const logoRequests = await routeEmployerLogos(page);
    // Cards draw every profile from the page itself, so no profile is read
    // one candidate at a time.
    const profileRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/sourcing/profile"))
        profileRequests.push(request.url());
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(cardsUrl(fixture.roleId));
    await openReviewStep(page);

    await expect(viewLink(page, "cards")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(reviewCandidateList(page)).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(25);

    const riverCard = candidateCard(page, "River Bista");
    const photo = riverCard.locator(
      'img[src="https://images.example.test/river.jpg"]',
    );
    await expect(photo).toBeVisible();
    await expect(photo).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(
      await photo.evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
    ).toBe(true);
    await expect(
      riverCard.getByText("New York, New York, United States"),
    ).toBeVisible();
    const link = riverCard.getByRole("link", {
      name: "LinkedIn profile for River Bista",
    });
    await expect(link).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/river-bista",
    );
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noreferrer");
    for (const heading of [card.evidence, card.experience, card.education]) {
      await expect(
        riverCard.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
    }
    await expect(employerLines(page, riverCard)).toHaveText([
      "Rippling",
      "Ping Identity",
    ]);
    expect(profileRequests).toEqual([]);
    const ripplingImage = riverCard.locator(`img[src="${ripplingLogo}"]`);
    await expect(ripplingImage).toBeVisible();
    await expect(ripplingImage).toHaveAttribute(
      "referrerpolicy",
      "no-referrer",
    );
    expect(
      await ripplingImage.evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
    ).toBe(true);
    await expect(riverCard.getByText("R", { exact: true })).toHaveCount(0);
    // Ping Identity's favicon was asked for and failed, so its initials stay.
    await expect
      .poll(() => logoRequests.map((request) => request.url))
      .toContain(pingIdentityLogo);
    await expect(
      riverCard.locator(`img[src="${pingIdentityLogo}"]`),
    ).toHaveCount(0);
    await expect(riverCard.getByText("PI", { exact: true })).toBeVisible();
    expect(logoRequests.map((request) => request.referrer)).toEqual(
      logoRequests.map(() => null),
    );
    for (const range of [
      "Jul 2024 → Oct 2025 (1 yr 4 mos)",
      "Apr 2022 → Nov 2023 (1 yr 8 mos)",
      "Sep 2021 → Apr 2022 (8 mos)",
      "Jun 2021 → Sep 2021 (4 mos)",
    ]) {
      await expect(riverCard.getByText(range, { exact: true })).toBeVisible();
    }
    await expect(riverCard.getByText(/^Oct 2025 → Now \(/u)).toBeVisible();
    await expect(riverCard.getByText("Baruch College")).toBeVisible();
    await expect(riverCard.getByText("Bachelor of Arts - BA")).toBeVisible();
    await expect(riverCard.getByText("2017 → 2021")).toBeVisible();

    const caseyCard = candidateCard(page, "Casey Returns");
    await expect(caseyCard.getByText("CR", { exact: true })).toBeVisible();
    await expect(employerLines(page, caseyCard)).toHaveText([
      "Ping Identity",
      "Rippling",
      "Ping Identity",
    ]);

    const olderCard = candidateCard(page, "Older Snapshot");
    await expect(olderCard.getByText("OS", { exact: true })).toBeVisible();
    await expect(olderCard.getByText(card.detailsNotSaved)).toBeVisible();
    await expect(olderCard.getByText(card.noEducation)).toBeVisible();
    await expect(olderCard.getByText(card.noWorkHistory)).toBeVisible();

    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(
      page.getByRole("article").filter({ hasText: /Overview|Contact/u }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Maybe" })).toHaveCount(0);

    await attachScreenshot(page, testInfo, "sourcing-candidate-cards-desktop");
    await page.setViewportSize({ width: 320, height: 900 });
    await noHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-candidate-cards-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-candidate-cards-320");
    await page.setViewportSize({ width: 1280, height: 900 });

    // Every link keeps the view.
    const pageSize = page.getByRole("combobox", {
      name: sourcing.results.filters.pageSize,
    });
    await pageSize.click();
    await page.getByRole("option", { name: "50", exact: true }).click();
    await expect(page).toHaveURL(/resultsPageSize=50/u);
    await expect(page).toHaveURL(/resultsView=cards/u);
    await expect(page.getByRole("article")).toHaveCount(27);
    await pageSize.click();
    await page.getByRole("option", { name: "25", exact: true }).click();
    await expect(page.getByRole("article")).toHaveCount(25);

    const next = page.getByRole("link", {
      name: sourcing.results.pagination.next,
    });
    await expect(next).toHaveAttribute("href", /resultsView=cards/u);
    await next.click();
    await expect(page).toHaveURL(/resultsPage=2/u);
    await expect(page).toHaveURL(/resultsView=cards/u);
    await expect(page.getByRole("article")).toHaveCount(2);

    await page
      .getByRole("combobox", { name: sourcing.results.filters.decision })
      .click();
    await page
      .getByRole("option", {
        name: sourcing.results.filters.decisionUndecided,
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/resultsReview=undecided/u);
    await expect(page).toHaveURL(/resultsView=cards/u);

    // The toggle, by mouse and by keyboard. Both choices are links, so Back
    // and Forward restore them.
    await viewLink(page, "focus").click();
    await expect(page).not.toHaveURL(/resultsView=/u);
    await expect(viewLink(page, "focus")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(reviewCandidateList(page)).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(0);
    await viewLink(page, "cards").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/resultsView=cards/u);
    await expect(page.getByRole("article").first()).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/resultsView=/u);
    await expect(reviewCandidateList(page)).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/resultsView=cards/u);
    await expect(page.getByRole("article").first()).toBeVisible();

    await page.reload();
    await expect(viewLink(page, "cards")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("article").first()).toBeVisible();
  });

  test("approves and rejects from a card with the row's footprints and keeps focus in the card", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      plain(1),
      plain(2),
      plain(3),
    ]);
    await page.goto(cardsUrl(fixture.roleId));
    await openReviewStep(page);
    await expectReviewProgress(page, { undecided: 3, ready: 0 });

    const approvalBefore = await readCandidateApprovalFootprint(fixture.roleId);
    const approvedTags = `${approvalTags.strong_trajectory}, ${approvalTags.target_company_match}`;
    const sourcingUrl = page.url();
    const first = candidateCard(page, "Candidate 1");
    const approvalDialog = await openApprovalDialog(
      page,
      first.getByRole("button", { name: decision.approve }),
    );
    const strongTrajectory = approvalDialog.getByRole("button", {
      name: approvalTags.strong_trajectory,
      exact: true,
    });
    const approveSave = approvalDialog.getByRole("button", {
      name: approveDialog.save,
      exact: true,
    });
    // The dialog opens on its tags with nothing chosen, and cannot be saved.
    await expect(strongTrajectory).toBeFocused();
    await expect(
      approvalDialog.getByRole("button", { pressed: true }),
    ).toHaveCount(0);
    await expect(approveSave).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect(approvalDialog).toBeVisible();
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual(
      approvalBefore,
    );
    // Space picks the focused tag, the arrow keys move along the group, and
    // Enter approves.
    await page.keyboard.press("Space");
    await expect(strongTrajectory).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Space");
    await expect(
      approvalDialog.getByRole("button", {
        name: approvalTags.target_company_match,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expectPickedTagStandsOut(
      approvalDialog,
      strongTrajectory,
      approvalDialog.getByRole("button", {
        name: approvalTags.exact_skill_match,
        exact: true,
      }),
    );
    await expect(approveSave).toBeEnabled();
    // The decision shows, and focus follows it, before the server answers.
    const posts = await holdDecisionPosts(page);
    await page.keyboard.press("Enter");
    await expect(approvalDialog).toBeHidden();
    await expect(
      first.getByText(approvedStatus(approvedTags), { exact: true }),
    ).toBeVisible();
    await expect(first.getByText(/^by Synthetic Operator ·/u)).toBeVisible();
    await expect(page).toHaveURL(sourcingUrl);
    await expect(
      first.getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
    await expect(
      first.getByRole("button", { name: rejection.trigger }),
    ).toHaveCount(0);
    await expect(first.getByRole("status")).toBeFocused();
    await expect.poll(() => posts.held()).toBe(1);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual(
      approvalBefore,
    );
    await posts.release();
    await expect
      .poll(() => readCandidateApprovalFootprint(fixture.roleId))
      .toEqual({
        approvalFeedback: approvalBefore.approvalFeedback + 1,
        enrichmentOutbox: approvalBefore.enrichmentOutbox,
        memberships: approvalBefore.memberships,
        ready: approvalBefore.ready + 1,
        reviewActions: approvalBefore.reviewActions + 1,
      });
    await posts.stop();
    // The reason is stored with the approval, and the label-quality guard
    // records which tag came first and how long the dialog was open.
    expect(await readNewestApprovalFeedback(fixture.roleId)).toMatchObject({
      reasonCode: "strong_trajectory",
      reasonText: null,
      linked: true,
      snapshot: {
        schemaVersion: 2,
        sourceKind: "approval",
        sourceCatalogVersion: 2,
        tags: ["strong_trajectory", "target_company_match"],
        sourceText: `${approvalTags.strong_trajectory}, ${approvalTags.target_company_match}`,
        note: null,
      },
      context: {
        schemaVersion: 2,
        view: "cards",
        firstReasonCode: "strong_trajectory",
        dialogOpenMs: expect.any(Number),
      },
    });
    await expectReviewProgress(page, { undecided: 2, ready: 1 });

    const second = candidateCard(page, "Candidate 2");
    // Escape cancels the approval dialog and records nothing.
    const cancelledApproval = await openApprovalDialog(
      page,
      second.getByRole("button", { name: decision.approve }),
    );
    await cancelledApproval
      .getByRole("button", {
        name: approvalTags.exact_skill_match,
        exact: true,
      })
      .click();
    await page.keyboard.press("Escape");
    await expect(cancelledApproval).toHaveCount(0);
    await expect(
      second.getByRole("button", { name: decision.approve }),
    ).toBeFocused();
    expect(
      (await readCandidateApprovalFootprint(fixture.roleId)).reviewActions,
    ).toBe(approvalBefore.reviewActions + 1);

    const rejectionBefore = await readCandidateRejectionFootprint(
      fixture.roleId,
    );
    await second.getByRole("button", { name: rejection.trigger }).click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      second.getByRole("button", { name: rejection.trigger }),
    ).toBeFocused();
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toEqual(
      rejectionBefore,
    );

    await rejectCandidate(
      page,
      second.getByRole("button", { name: rejection.trigger }),
      rejection.standards.too_senior,
    );
    await expect(
      second.getByText(rejectedStatus(rejection.standards.too_senior), {
        exact: true,
      }),
    ).toBeVisible();
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toEqual({
      ...rejectionBefore,
      rejected: rejectionBefore.rejected + 1,
      rejectionFeedback: rejectionBefore.rejectionFeedback + 1,
      reviewActions: rejectionBefore.reviewActions + 1,
    });

    const third = candidateCard(page, "Candidate 3");
    await third.getByRole("button", { name: rejection.trigger }).click();
    const customDialog = page.getByRole("dialog", { name: rejection.title });
    await customDialog
      .getByLabel(rejection.customLabel)
      .fill("Missing the required customer discovery experience");
    const customSaved = nextDecisionResponse(page);
    await customDialog.getByRole("button", { name: rejection.save }).click();
    await expect(
      third.getByText("Missing the required customer discovery experience"),
    ).toBeVisible();
    await customSaved;
    await expectReviewProgress(page, { undecided: 0, ready: 1 });

    await page.reload();
    await expect(
      candidateCard(page, "Candidate 1").getByText(
        approvedStatus(approvedTags),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      candidateCard(page, "Candidate 2").getByText(
        rejection.standards.too_senior,
      ),
    ).toBeVisible();
    await expect(
      candidateCard(page, "Candidate 3").getByText(
        "Missing the required customer discovery experience",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: rejection.trigger }),
    ).toHaveCount(0);
    // A decided card says what was decided, and an eligible candidate is
    // never "ready to publish" beside it.
    await expect(page.getByText(/Ready to publish/u)).toHaveCount(0);
    await attachScreenshot(page, testInfo, "sourcing-candidate-cards-decided");
  });

  test("opens a candidate in Focus from the card's name", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      plain(1),
      plain(2),
      plain(3),
    ]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(cardsUrl(fixture.roleId));
    await openReviewStep(page);
    await expect(page.getByRole("article")).toHaveCount(3);

    await candidateCard(page, "Candidate 2")
      .getByRole("link", { name: "Candidate 2", exact: true })
      .click();
    await expect(page).toHaveURL(/[?&]candidate=/u);
    await expect(page).not.toHaveURL(/[?&]resultsView=/u);
    await expect(viewLink(page, "focus")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 2",
      }),
    ).toBeVisible();
    // The choice is the address, so it survives a reload.
    await page.reload();
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await switchReviewView(page, "cards");
    await expect(page.getByRole("article")).toHaveCount(3);
  });
});

test.describe("the Sourcing tab's card view in dark mode at phone width", () => {
  test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } });

  test("keeps the cards, the stored decisions and the reason dialog readable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [river, plain(2)]);
    await routeFixturePhotos(page);
    await page.goto(cardsUrl(fixture.roleId));
    await openReviewStep(page);
    await expectReviewProgress(page, { undecided: 2, ready: 0 });

    const approval = await openApprovalDialog(
      page,
      candidateCard(page, "River Bista").getByRole("button", {
        name: decision.approve,
      }),
    );
    const otherTag = approval.getByRole("button", {
      name: approvalTags.other,
      exact: true,
    });
    await otherTag.click();
    await expect(
      approval.getByText(approveDialog.noteRequiredForOther),
    ).toBeVisible();
    await expectPickedTagStandsOut(
      approval,
      otherTag,
      approval.getByRole("button", {
        name: approvalTags.strong_trajectory,
        exact: true,
      }),
    );
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-candidate-cards-approve-dialog-dark-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "sourcing-candidate-cards-approve-dialog-dark-320",
    );
    await submitApproval(approval, {
      tags: [approvalTags.exact_skill_match],
      note: "Shipped the same platform",
    });
    await expect(approval).toBeHidden();
    // The badge reads the decision as one sentence: the tags and the note ride
    // inside the status, which also names the Ready pool.
    await expect(
      candidateCard(page, "River Bista").getByText(
        approvedStatus(
          `${approvalTags.other}, ${approvalTags.exact_skill_match} — Shipped the same platform`,
        ),
        { exact: true },
      ),
    ).toBeVisible();

    const other = candidateCard(page, "Candidate 2");
    await other.getByRole("button", { name: rejection.trigger }).click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-candidate-cards-dialog-dark-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "sourcing-candidate-cards-dialog-dark-320",
    );
    await dialog
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await expect(
      other.getByText(rejectedStatus(rejection.standards.too_senior), {
        exact: true,
      }),
    ).toBeVisible();

    await noHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-candidate-cards-dark-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-candidate-cards-dark-320");
  });
});
