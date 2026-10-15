import {
  expect,
  type Locator,
  type Page,
  type Request,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { approvalTags, approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  approveAndNextButton,
  approvedStatus,
  candidateDetail,
  candidateItem,
  expectReviewProgress,
  openCandidate,
  openReviewStep,
  rejectedStatus,
  reviewCandidateList,
  switchReviewView,
  undecidedEligibleStatus,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  readCandidateApprovalFootprint,
  readCandidateRejectionFootprint,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const review = sourcing.review;
const shortcuts = review.shortcuts;
const approveDialog = sourcing.results.decision.approveDialog;
const view = sourcing.results.view;
const rejection = englishMessages.Product.rejection;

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
 * approval control, so Run starts enabled. */
async function seedApprovedRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    oneFilterSpec,
    "Current title includes Founding Account Executive",
    "No ranking criteria yet.",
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

function month(value: string) {
  return { precision: "month", value } as const;
}

/** A candidate whose saved profile is long enough to scroll on a phone. */
const longProfile: SourcingRunResultFixtureRow = {
  currentCompanyName: "Rippling",
  currentTitle: "Senior Sales Development Representative",
  employment: {
    current: [
      {
        employerName: "Rippling",
        endDate: null,
        startDate: month("2025-10"),
        title: "Senior Sales Development Representative",
      },
    ],
    past: [
      {
        employerName: "Rippling",
        endDate: month("2025-10"),
        startDate: month("2024-07"),
        title: "Sales Development Representative",
      },
      {
        employerName: "Ping Identity",
        endDate: month("2023-11"),
        startDate: month("2022-04"),
        title: "Associate Account Manager",
      },
      {
        employerName: "Ping Identity",
        endDate: month("2022-04"),
        startDate: month("2021-09"),
        title: "Outbound Sales Development Representative",
      },
      {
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

async function seedRun(
  page: Page,
  rows: readonly SourcingRunResultFixtureRow[],
  memberId: string,
): Promise<string> {
  const fixture = await createSourcingFixture(memberId);
  await seedApprovedRole(page, fixture.roleId, fixture.memberId);
  await requestRun(page);
  await settleQueuedSourcingRun(fixture.roleId, rows);
  return fixture.roleId;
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

/** Approves the selected candidate with the keyboard alone: A opens the
 * dialog, Space picks a tag and Enter approves, as the dialog's hint says. */
async function approveWithKeyboard(page: Page): Promise<void> {
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: approveDialog.title });
  await expect(dialog).toBeVisible();
  const tag = dialog.getByRole("button", {
    exact: true,
    name: approvalTags.strong_trajectory,
  });
  await tag.focus();
  await page.keyboard.press("Space");
  await expect(tag).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
}

function address(page: Page): Promise<string> {
  return page.evaluate(() => document.URL);
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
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

test.describe("the Review step's Focus view", () => {
  test("lists the page, shows one candidate and advances through approvals and rejections", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const roleId = await seedRun(
      page,
      [plain(1), plain(2), plain(3)],
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);
    await expectReviewProgress(page, {
      decided: { done: 0, of: 3 },
      ready: 0,
      undecided: 3,
    });

    // Focus is the default view: a list, the first undecided candidate
    // selected beside it, and nothing written to the address yet.
    await expect(viewLink(page, "focus")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(reviewCandidateList(page).getByRole("listitem")).toHaveCount(
      3,
    );
    await expect(candidateItem(page, "Candidate 1")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      undecidedEligibleStatus,
    );
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 1",
      }),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]candidate=/u);
    await expect(page.getByText(/Ready to publish/u)).toHaveCount(0);
    await attachScreenshot(page, testInfo, "sourcing-review-focus-desktop");

    // Approve and next: the stored footprint is the one a card writes, the
    // list says what was decided and the next candidate takes focus.
    const approvalBefore = await readCandidateApprovalFootprint(roleId);
    const sourcingPath = `/roles/${roleId}/sourcing`;
    let actionPosts = 0;
    let refreshReads = 0;
    const countRequest = (request: Request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname.endsWith("/sourcing")
      )
        actionPosts += 1;
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        sourcingPath,
      );
      if (described?.kind === "refresh" && described.method === "GET")
        refreshReads += 1;
    };
    page.on("request", countRequest);
    await approveCandidate(page, approveAndNextButton(page));
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(),
    );
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 2",
      }),
    ).toBeFocused();
    await expect(page).toHaveURL(/[?&]candidate=/u);
    expect(await readCandidateApprovalFootprint(roleId)).toEqual({
      approvalFeedback: approvalBefore.approvalFeedback + 1,
      enrichmentOutbox: approvalBefore.enrichmentOutbox,
      memberships: approvalBefore.memberships,
      ready: approvalBefore.ready + 1,
      reviewActions: approvalBefore.reviewActions + 1,
    });
    await expectReviewProgress(page, {
      decided: { done: 1, of: 3 },
      ready: 1,
      undecided: 2,
    });
    page.off("request", countRequest);
    // One action POST carries the re-rendered page back, so nothing asks for
    // the page again.
    expect(actionPosts).toBe(1);
    expect(refreshReads).toBe(0);

    // Reject through the existing dialog, with the same footprint a card
    // writes; the next candidate follows.
    const rejectionBefore = await readCandidateRejectionFootprint(roleId);
    await candidateDetail(page)
      .getByRole("button", { name: rejection.trigger })
      .click();
    await page
      .getByRole("dialog", { name: rejection.title })
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    await expect(candidateItem(page, "Candidate 3")).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(await readCandidateRejectionFootprint(roleId)).toEqual({
      ...rejectionBefore,
      rejected: rejectionBefore.rejected + 1,
      rejectionFeedback: rejectionBefore.rejectionFeedback + 1,
      reviewActions: rejectionBefore.reviewActions + 1,
    });

    // The last undecided candidate: nothing is left on the page, which says
    // so and offers Outreach for the two approved.
    await approveCandidate(page, approveAndNextButton(page));
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: review.allDecided,
      }),
    ).toBeFocused();
    await expect(candidateItem(page, "Candidate 3")).toContainText(
      approvedStatus(),
    );
    const send = candidateDetail(page).getByRole("link", {
      name: "Send 2 to Outreach",
    });
    await expect(send).toHaveAttribute("href", `/roles/${roleId}/outreach`);
    await expect(
      candidateDetail(page).getByRole("link", { name: review.nextPage }),
    ).toHaveCount(0);
    await expectReviewProgress(page, {
      decided: { done: 3, of: 3 },
      ready: 2,
      undecided: 0,
    });
    await expect(page.getByText(/Ready to publish/u)).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-review-focus-decided-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-review-focus-decided");

    // Choosing a decided candidate leaves the panel and shows the decision.
    const detail = await openCandidate(page, "Candidate 2");
    await expect(
      detail.getByText(rejectedStatus(rejection.standards.too_senior)),
    ).toBeVisible();
    await expect(detail.getByText(/^by Synthetic Operator ·/u)).toBeVisible();
    await expect(
      detail.getByRole("button", { name: rejection.trigger }),
    ).toHaveCount(0);

    // The stored decisions survive a reload.
    await page.reload();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(),
    );
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    await expect(candidateItem(page, "Candidate 3")).toContainText(
      approvedStatus(),
    );
  });

  test("keeps the selection in the address without reading the page again", async ({
    page,
    syntheticSession,
  }) => {
    const roleId = await seedRun(
      page,
      [plain(1), plain(2), plain(3)],
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);

    let refreshes = 0;
    page.on("request", (request) => {
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${roleId}/sourcing`,
      );
      if (described?.kind === "refresh") refreshes += 1;
    });
    const historyLength = await page.evaluate(() => history.length);

    await openCandidate(page, "Candidate 3");
    await expect(page).toHaveURL(/[?&]candidate=/u);
    await openCandidate(page, "Candidate 2");
    await expect(page).toHaveURL(/[?&]candidate=/u);
    // replaceState: the address changed, no entry was added and no request
    // for the page was made.
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    expect(refreshes).toBe(0);

    await openCandidate(page, "Candidate 3");
    await page.reload();
    await expect(candidateItem(page, "Candidate 3")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 3",
      }),
    ).toBeVisible();

    // A candidate this page does not hold falls back to the default and says so.
    const url = new URL(page.url());
    url.searchParams.set("candidate", "ffffffff-ffff-4fff-8fff-ffffffffffff");
    await page.goto(`${url.pathname}${url.search}`);
    await expect(page.getByText(review.notOnPage)).toBeVisible();
    await expect(candidateItem(page, "Candidate 1")).toHaveAttribute(
      "aria-current",
      "true",
    );

    // An old table address opens Focus and the address drops the old value.
    await page.goto(`/roles/${roleId}/sourcing?step=review&resultsView=table`);
    await expect(reviewCandidateList(page)).toBeVisible();
    await expect(viewLink(page, "focus")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page).not.toHaveURL(/resultsView=/u);

    // The choice survives a switch to Cards and back.
    await openCandidate(page, "Candidate 2");
    await switchReviewView(page, "cards");
    await expect(page.getByRole("article")).toHaveCount(3);
    await switchReviewView(page, "focus");
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  test("reviews with the keyboard alone", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const roleId = await seedRun(
      page,
      [plain(1), plain(2), plain(3)],
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);
    await expectReviewProgress(page, {
      decided: { done: 0, of: 3 },
      ready: 0,
      undecided: 3,
    });

    // Each key is printed inside its button, and the selected candidate is
    // announced with the description of all four.
    const detail = candidateDetail(page);
    for (const [name, letter] of [
      [review.approveAndNext, shortcuts.approve],
      [rejection.trigger, shortcuts.reject],
      [review.next, shortcuts.next],
      [review.previous, shortcuts.previous],
    ] as const) {
      await expect(
        detail.getByRole("button", { exact: true, name }).locator("kbd"),
      ).toHaveText(letter);
    }
    await expect(page.getByText(shortcuts.description)).toBeVisible();
    await expect(
      candidateItem(page, "Candidate 1"),
    ).toHaveAccessibleDescription(shortcuts.description);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-review-keyboard-hints-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-review-keyboard-hints");

    // Outside the Review region the keys are the page's own.
    const startAddress = await address(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    for (const letter of ["a", "r", "j", "k"])
      await page.keyboard.press(letter);
    expect(await address(page)).toBe(startAddress);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // J and K move the selection and the focus with it, one candidate in the
    // tab order.
    await candidateItem(page, "Candidate 1").focus();
    await page.keyboard.press("j");
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(candidateItem(page, "Candidate 2")).toBeFocused();
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "tabindex",
      "0",
    );
    await expect(candidateItem(page, "Candidate 1")).toHaveAttribute(
      "tabindex",
      "-1",
    );
    await expect(
      detail.getByRole("heading", { level: 3, name: "Candidate 2" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/[?&]candidate=/u);
    await page.keyboard.press("k");
    await expect(candidateItem(page, "Candidate 1")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(candidateItem(page, "Candidate 1")).toBeFocused();
    await expect(
      detail.getByRole("heading", { level: 3, name: "Candidate 1" }),
    ).toBeVisible();

    // A shortcut never fires with a modifier held.
    await page.keyboard.press("Shift+A");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // A opens the Approve dialog and approves nothing by itself. Inside it
    // the page's shortcuts are off: the letters do nothing on a tag and are
    // typed into the note.
    const approvalBefore = await readCandidateApprovalFootprint(roleId);
    await page.keyboard.press("a");
    const approval = page.getByRole("dialog", { name: approveDialog.title });
    await expect(approval).toBeVisible();
    const addressInApproval = await address(page);
    const approvalNote = approval.getByRole("textbox", {
      name: approveDialog.noteLabel,
    });
    await approvalNote.focus();
    await approvalNote.pressSequentially("ajkr");
    await expect(approvalNote).toHaveValue("ajkr");
    await approvalNote.fill("");
    const strongTrajectory = approval.getByRole("button", {
      exact: true,
      name: approvalTags.strong_trajectory,
    });
    await strongTrajectory.focus();
    for (const letter of ["a", "r", "j", "k"])
      await page.keyboard.press(letter);
    await expect(approval).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(await address(page)).toBe(addressInApproval);
    expect(await readCandidateApprovalFootprint(roleId)).toEqual(
      approvalBefore,
    );

    // Space picks the tag and Enter approves, writing what the dialog's
    // Approve button writes, and the next candidate takes focus.
    await page.keyboard.press("Space");
    await expect(strongTrajectory).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await expect(approval).toBeHidden();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(),
    );
    await expect(candidateItem(page, "Candidate 2")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      detail.getByRole("heading", { level: 3, name: "Candidate 2" }),
    ).toBeFocused();
    expect(await readCandidateApprovalFootprint(roleId)).toEqual({
      approvalFeedback: approvalBefore.approvalFeedback + 1,
      enrichmentOutbox: approvalBefore.enrichmentOutbox,
      memberships: approvalBefore.memberships,
      ready: approvalBefore.ready + 1,
      reviewActions: approvalBefore.reviewActions + 1,
    });

    // The address follows the decision only once the refreshed page carries
    // it, so wait for that page before reading the address the dialog must keep.
    await expectReviewProgress(page, { undecided: 2 });

    // R opens the rejection dialog, where the page's shortcuts are off: the
    // letters are typed into the field and do nothing on its buttons.
    const rejectionBefore = await readCandidateRejectionFootprint(roleId);
    await page.keyboard.press("r");
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    const addressInDialog = await address(page);
    const note = dialog.getByRole("textbox");
    await note.focus();
    await note.pressSequentially("ajkr");
    await expect(note).toHaveValue("ajkr");
    await note.fill("");
    const reason = dialog.getByRole("button", {
      name: rejection.standards.too_senior,
    });
    await reason.focus();
    for (const letter of ["a", "r", "j", "k"])
      await page.keyboard.press(letter);
    expect(await address(page)).toBe(addressInDialog);
    await expect(dialog).toBeVisible();

    // Enter on a reason rejects, and the next candidate follows.
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    await expect(candidateItem(page, "Candidate 3")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      detail.getByRole("heading", { level: 3, name: "Candidate 3" }),
    ).toBeFocused();
    expect(await readCandidateRejectionFootprint(roleId)).toEqual({
      ...rejectionBefore,
      rejected: rejectionBefore.rejected + 1,
      rejectionFeedback: rejectionBefore.rejectionFeedback + 1,
      reviewActions: rejectionBefore.reviewActions + 1,
    });

    // The last approval leaves nothing to decide on the page.
    await approveWithKeyboard(page);
    await expect(
      detail.getByRole("heading", { level: 3, name: review.allDecided }),
    ).toBeFocused();
    await expect(candidateItem(page, "Candidate 3")).toContainText(
      approvedStatus(),
    );
    await expectReviewProgress(page, {
      decided: { done: 3, of: 3 },
      ready: 2,
      undecided: 0,
    });
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-review-keyboard-decided-axe",
      page,
      testInfo,
    });
  });

  test("shows a legacy run's Match and Tier in the detail pane", async ({
    page,
    syntheticSession,
  }) => {
    const roleId = await seedRun(
      page,
      [plain(1), plain(2)],
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);

    await expect(page.getByRole("tab")).toHaveCount(0);
    const detail = candidateDetail(page);
    for (const term of [
      sourcing.results.columns.match,
      sourcing.results.columns.tier,
      sourcing.results.columns.trajectory,
      sourcing.results.columns.tenure,
    ]) {
      await expect(detail.getByText(term, { exact: true })).toBeVisible();
    }
    await expect(
      detail.getByRole("heading", { name: review.againstChecklist }),
    ).toHaveCount(0);
    await expect(
      detail.getByRole("link", {
        name: "LinkedIn profile for Candidate 1",
      }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/candidate-1");
  });
});

test.describe("the Review step's Focus view at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("shows the list alone, opens a candidate with Back and keeps the action bar in reach", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const roleId = await seedRun(
      page,
      [longProfile, plain(2), plain(3)],
      syntheticSession.ids.memberId,
    );
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);

    await expect(reviewCandidateList(page)).toBeVisible();
    await expect(candidateDetail(page)).toBeHidden();
    await expect(page.getByText(review.selectPrompt)).toBeVisible();
    await noHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-review-focus-list-390-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-review-focus-list-390");

    await candidateItem(page, "River Bista").click();
    await expect(reviewCandidateList(page)).toBeHidden();
    const detail = candidateDetail(page);
    const heading = detail.getByRole("heading", {
      level: 3,
      name: "River Bista",
    });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL(/[?&]candidate=/u);
    await noHorizontalOverflow(page);

    // The decision bar is pinned to the bottom of the screen, whatever the
    // length of the profile above it.
    const bar = approveAndNextButton(page);
    await expect(bar).toBeVisible();
    // The shortcut hints are for a keyboard, so a phone does not show them.
    await expect(detail.locator("kbd")).toHaveCount(4);
    for (const hint of await detail.locator("kbd").all()) {
      await expect(hint).toBeHidden();
    }
    await heading.scrollIntoViewIfNeeded();
    const box = await bar.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-review-focus-detail-390-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-review-focus-detail-390");

    // Back returns to the list, clears the address and puts focus on the
    // candidate it came from.
    await detail.getByRole("button", { name: review.back }).click();
    await expect(reviewCandidateList(page)).toBeVisible();
    await expect(candidateDetail(page)).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]candidate=/u);
    await expect(candidateItem(page, "River Bista")).toBeFocused();

    // Approving moves to the next candidate in the pane, not back to the list.
    await candidateItem(page, "River Bista").click();
    await approveCandidate(page, approveAndNextButton(page));
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 2",
      }),
    ).toBeFocused();
    await expect(reviewCandidateList(page)).toBeHidden();
    await noHorizontalOverflow(page);
  });
});

test.describe("the Review step's Focus view in dark mode", () => {
  test.use({ colorScheme: "dark" });

  for (const size of [
    { height: 900, name: "1440", phone: false, width: 1440 },
    { height: 844, name: "390", phone: true, width: 390 },
  ]) {
    test(`keeps the list, the detail and the decisions readable at ${size.name}`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const roleId = await seedRun(
        page,
        [plain(1), plain(2), plain(3)],
        syntheticSession.ids.memberId,
      );
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(`/roles/${roleId}/sourcing`);
      await openReviewStep(page);

      // One approved candidate beside undecided ones, so both statuses the
      // list can show are on screen.
      if (size.phone) await candidateItem(page, "Candidate 1").click();
      await approveCandidate(page, approveAndNextButton(page));
      await expect(
        candidateDetail(page).getByRole("heading", {
          level: 3,
          name: "Candidate 2",
        }),
      ).toBeFocused();
      await expectReviewProgress(page, {
        decided: { done: 1, of: 3 },
        undecided: 2,
      });
      if (size.phone) {
        await candidateDetail(page)
          .getByRole("button", { name: review.back })
          .click();
        await expect(reviewCandidateList(page)).toBeVisible();
      }
      await expect(candidateItem(page, "Candidate 1")).toContainText(
        approvedStatus(),
      );
      await expect(candidateItem(page, "Candidate 2")).toContainText(
        undecidedEligibleStatus,
      );
      if (!size.phone) {
        await expect(approveAndNextButton(page).locator("kbd")).toBeVisible();
      }
      await noHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `sourcing-review-focus-dark-${size.name}-axe`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `sourcing-review-focus-dark-${size.name}`,
      );

      if (size.phone) {
        await candidateItem(page, "Candidate 2").click();
        await expect(candidateDetail(page)).toBeVisible();
        await noHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `sourcing-review-focus-detail-dark-${size.name}-axe`,
          page,
          testInfo,
        });
        await attachScreenshot(
          page,
          testInfo,
          `sourcing-review-focus-detail-dark-${size.name}`,
        );
      }
    });
  }
});
