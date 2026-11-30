import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingReviewFixture,
  createAutonomousSourcingSeniorityFixture,
  readAutonomousSourcingReviewEvidence,
  type AutonomousSourcingReviewFixture,
  type AutonomousSourcingReviewRole,
  type AutonomousSourcingSeniorityFixture,
} from "./autonomous-sourcing-review-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";
import {
  deleteMarketCompanies,
  insertMarketCompanyForTarget,
  insertMarketSignal,
  readTargetProviderId,
} from "./market-signals-fixture";
import { archiveRole } from "./autonomous-sourcing-fixture";
import {
  clearCompensationReview,
  seedAutonomousCompensationReview,
} from "./compensation-fixture";

const role = englishMessages.Product.AutonomousSourcing.role;
const review = role.review;
const decision = review.decision;
const listRoute = "/beta/autonomous-sourcing";
const candidates = englishMessages.Product.Role.candidates;
const marketCopy = englishMessages.Product.MarketSignals;

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingReviewFixture;
  seniorityFixture: AutonomousSourcingSeniorityFixture;
}>({
  seniorityFixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingSeniorityFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingReviewFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

test.use({ video: "on" });

const rolePath = (target: AutonomousSourcingReviewRole) =>
  `${listRoute}/${target.roleId}`;

const reviewRegion = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: review.title });

const button = (scope: Locator | Page, name: string): Locator =>
  scope.getByRole("button", { exact: true, name });

async function openReview(
  page: Page,
  target: AutonomousSourcingReviewRole,
): Promise<Locator> {
  await page.goto(`${rolePath(target)}/review`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  return waitForLandmark(reviewRegion(page));
}

/** The status and alert regions of the review screen, read as one text. */
async function said(region: Locator): Promise<string> {
  return (
    await region.locator('[role="status"], [role="alert"]').allInnerTexts()
  )
    .join(" ")
    .trim();
}

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function attachScreenshot(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

const approved = (name: string) =>
  `${name} was approved and is in the Ready pool. Nothing was sent.`;

test.describe("compensation on autonomous review cards", () => {
  for (const width of [1280, 390]) {
    test(`refreshes a pending compensation estimate without withdrawing the current candidate at ${width}px`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const target = fixture.phoneRole;
      const person = target.people[0];
      if (person === undefined)
        throw new Error("Compensation fixture person missing.");
      const compensation = englishMessages.Product.Compensation;
      try {
        await seedAutonomousCompensationReview(
          target.roleId,
          person.resultId,
          "queued",
        );
        const region = await openReview(page, target);
        const heading = region.getByRole("heading", {
          level: 3,
          name: person.fullName,
        });
        await expect(heading).toBeVisible();
        await expect(region.getByText(compensation.pending)).toBeVisible();
        await seedAutonomousCompensationReview(
          target.roleId,
          person.resultId,
          "completed",
        );
        const refresh = region.getByRole("button", {
          name: compensation.refresh,
          exact: true,
        });
        await expectHydrated(refresh);
        await refresh.click();
        await expect(
          region.getByText(
            compensation.comparison.above_budget.replace(
              "{basis}",
              compensation.components.total,
            ),
          ),
        ).toBeVisible();
        await expect(heading).toBeVisible();
        await expect(
          region.getByRole("button", { name: decision.approve, exact: true }),
        ).toBeVisible();
        await attachScreenshot(
          page,
          testInfo,
          `autonomous-compensation-${width}`,
        );
        await expectNoOverflow(page);
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `autonomous-compensation-${width}-axe`,
        });
        await page.reload();
        const reloaded = reviewRegion(page);
        await expect(
          reloaded.getByRole("heading", { level: 3, name: person.fullName }),
        ).toHaveCount(0);
        const include = page.getByRole("link", {
          name: compensation.includeAboveBudget.replace("{count, number}", "1"),
          exact: true,
        });
        await expect(include).toBeVisible();
        await expectHydrated(include);
        await include.click();
        await expect(
          reloaded.getByRole("heading", { level: 3, name: person.fullName }),
        ).toBeVisible();
        await button(reloaded, decision.approve).click();
        await button(reloaded, decision.confirmApprove).click();
        await expect(reloaded.getByRole("status")).toContainText(
          approved(person.fullName),
        );
        expect(
          (await readAutonomousSourcingReviewEvidence(target.roleId)).decisions,
        ).toMatchObject([
          { fullName: person.fullName, kind: "approved", hasCandidacy: true },
        ]);
      } finally {
        await clearCompensationReview(target.roleId);
      }
    });
  }
});

test.describe("reviewing the autonomous sourcing queue", () => {
  test("shows the strongest person first with the judge's reading and the saved profile", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.orderRole);
    const [maybe, strong] = fixture.orderRole.people;
    if (maybe === undefined || strong === undefined)
      throw new Error("The fixture holds two people");
    const card = region.getByRole("article");

    await expect(
      card.getByRole("heading", { level: 3, name: strong.fullName }),
    ).toBeVisible();
    await expect(
      region.getByText("2 people are waiting for your decision.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      region.getByText("1 strong, 1 maybe.", { exact: true }),
    ).toBeVisible();
    await expect(region.getByText(maybe.fullName)).toHaveCount(0);
    await expect(
      card.getByText(review.verdict.strong, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(
        "Runs payment systems and leads engineers, as the Role asks.",
        { exact: true },
      ),
    ).toBeVisible();

    const first = card
      .getByRole("listitem")
      .filter({ hasText: "Five years running payment systems" });
    await expect(
      first.getByText(review.reading.met, { exact: true }),
    ).toBeVisible();
    await expect(
      first.getByText("Evidence: “Led card payment systems.”", { exact: true }),
    ).toBeVisible();
    await expect(
      card
        .getByRole("listitem")
        .filter({ hasText: "Has led a team of engineers" })
        .getByText("Evidence: “Managed a team of engineers.”", { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(
        "Found by searching Northwind Synthetic (named in the Role Brain).",
        { exact: true },
      ),
    ).toBeVisible();

    // The profile is the stored snapshot, read when the card appeared.
    await expect(
      card.getByRole("heading", { name: "Recent experience" }),
    ).toBeVisible();
    await expect(card.getByText("Synthetic University")).toBeVisible();

    // The first sight of the card is recorded once.
    await expect
      .poll(
        async () =>
          (await readAutonomousSourcingReviewEvidence(fixture.orderRole.roleId))
            .resultsShown,
      )
      .toBe(1);
  });

  for (const width of [320, 390, 1280] as const) {
    test(`shows the market signals of the company that found the person on the card at ${String(width)}px`, async ({
      fixture,
      page,
    }, testInfo) => {
      const target = fixture.phoneRole;
      const providerId = await readTargetProviderId(
        target.roleId,
        target.companyName,
      );
      const market = await insertMarketCompanyForTarget(providerId, {
        name: `${target.companyName} Market`,
        score: 9_850,
      });
      try {
        await insertMarketSignal(market.marketCompanyId, {
          daysAgo: 12,
          kind: "down_round",
          strength: "medium",
        });
        await page.setViewportSize({ width, height: 900 });
        const region = await openReview(page, target);
        const card = region.getByRole("article");

        const section = card
          .getByRole("heading", {
            name: marketCopy.target.sectionTitle.replace(
              "{company}",
              target.companyName,
            ),
          })
          .locator("xpath=ancestor::section[1]");
        await expect(section).toBeVisible();
        await expect(section.getByText("Openness score 9,850")).toBeVisible();
        await expect(
          section
            .getByRole("list", { name: marketCopy.summary.signalsLabel })
            .getByRole("listitem"),
        ).toHaveCount(1);
        await expect(section).toContainText(marketCopy.kinds.down_round);
        await expect(section).toContainText(marketCopy.strengths.medium);
        await expect(section.locator("form")).toHaveCount(0);
        await expect(section.getByRole("button")).toHaveCount(0);
        await expectNoOverflow(page);
        await attachScreenshot(
          page,
          testInfo,
          `review-market-signals-${width}`,
        );
        await expectNoAccessibilityViolations({
          attachmentName: `review-market-signals-${width}`,
          page,
          testInfo,
        });
      } finally {
        await deleteMarketCompanies([market]);
        for (const created of Object.values(fixture)) {
          await archiveRole(created.roleId);
        }
      }
    });
  }

  test("says a company no market company matches is not tracked, beside a card that still shows", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.orderRole);
    const card = region.getByRole("article");

    await expect(
      card.getByText(marketCopy.target.untracked, { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(/Openness score/u)).toHaveCount(0);
    for (const created of Object.values(fixture)) {
      await archiveRole(created.roleId);
    }
  });

  test("approves a person into the Ready pool and sends nothing", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.approveRole);
    const [person] = fixture.approveRole.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    await expectHydrated(button(region, decision.approve));
    const before = await readAutonomousSourcingReviewEvidence(
      fixture.approveRole.roleId,
    );
    expect(before.outboxEvents).toBe(1);
    expect(before.compensationResultIds).toEqual([person.resultId]);
    expect(before.unexpectedOutboxEvents).toBe(0);

    await button(region, decision.approve).click();
    await button(region, decision.confirmApprove).click();

    await expect(region.getByRole("status")).toContainText(
      approved(person.fullName),
    );
    await expect(
      region.getByRole("heading", { name: review.empty.title }),
    ).toBeVisible();
    const decided = region.getByRole("list", { name: review.decided.title });
    await expect(
      decided.getByText(review.decided.approved, { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingReviewEvidence(
      fixture.approveRole.roleId,
    );
    expect(evidence.candidacies).toEqual([
      {
        approveEventSource: "autonomous_sourcing_review_decision",
        fullName: person.fullName,
        openEventSource: "autonomous_sourcing_result",
        origin: "autonomous_sourcing",
        state: "cpl_approved",
      },
    ]);
    expect(evidence.decisions).toEqual([
      {
        dwellRecorded: true,
        fullName: person.fullName,
        hasCandidacy: true,
        kind: "approved",
        note: null,
        quickPicks: [],
        supersedesAnother: false,
      },
    ]);
    expect(evidence.resultStatuses).toEqual([
      { fullName: person.fullName, status: "approved" },
    ]);
    expect(evidence.auditActions).toEqual([
      "autonomous_sourcing.result_approved",
    ]);
    // Approving sends nothing and makes no campaign, membership or outreach row.
    expect(evidence.outboxEvents).toBe(before.outboxEvents);
    expect(evidence.compensationResultIds).toEqual(
      before.compensationResultIds,
    );
    expect(evidence.unexpectedOutboxEvents).toBe(0);
    expect(evidence.campaigns).toBe(0);
    expect(evidence.campaignMemberships).toBe(0);
    expect(evidence.feedbackEvents).toBe(0);
    expect(evidence.reviewActions).toBe(0);

    await decided.getByRole("link", { name: review.decided.readyPool }).click();
    await expect(page).toHaveURL(
      `/roles/${fixture.approveRole.roleId}/outreach`,
    );

    // The approved candidacy carries the stored origin, so the Candidates tab
    // tags it in words.
    await page.goto(`/roles/${fixture.approveRole.roleId}/candidates`);
    const candidateRow = page.getByRole("row", { name: person.fullName });
    await expect(
      candidateRow.getByText(candidates.origin.autonomousSourcing, {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("keeps Reject closed until there is a reason, then rejects and moves on", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.rejectRole);
    const [strong, maybe] = fixture.rejectRole.people;
    if (maybe === undefined || strong === undefined)
      throw new Error("The fixture holds two people");
    await expectHydrated(button(region, decision.reject));
    await expect(
      region.getByRole("heading", { level: 3, name: strong.fullName }),
    ).toBeVisible();

    await button(region, decision.reject).click();
    const confirm = button(region, decision.confirmReject);
    await expect(confirm).toBeDisabled();
    await expect(region.getByText(decision.needReason)).toBeVisible();
    await region.getByRole("textbox").fill("   ");
    await expect(confirm).toBeDisabled();

    await button(region, decision.picks.wrong_level).click();
    await expect(confirm).toBeEnabled();
    await confirm.click();

    await expect(region.getByRole("status")).toContainText(
      `${strong.fullName} was rejected.`,
    );
    await expect(
      region.getByRole("heading", { level: 3, name: maybe.fullName }),
    ).toBeVisible();
    await expect(
      region.getByText("1 person is waiting for your decision.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      region.getByText("Reasons: Wrong level", { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingReviewEvidence(
      fixture.rejectRole.roleId,
    );
    expect(evidence.decisions).toEqual([
      {
        dwellRecorded: true,
        fullName: strong.fullName,
        hasCandidacy: false,
        kind: "rejected",
        note: null,
        quickPicks: ["wrong_level"],
        supersedesAnother: false,
      },
    ]);
    expect(evidence.candidacies).toEqual([]);
    // The evidence is listed by name, so the order is the names' own.
    expect(evidence.resultStatuses).toEqual(
      [
        { fullName: strong.fullName, status: "rejected" },
        { fullName: maybe.fullName, status: "queued" },
      ].sort((left, right) => left.fullName.localeCompare(right.fullName)),
    );
  });

  test("changes a rejection into an approval by a new decision", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.changeRole);
    const [person] = fixture.changeRole.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    await expectHydrated(button(region, decision.reject));
    const before = await readAutonomousSourcingReviewEvidence(
      fixture.changeRole.roleId,
    );
    expect(before.outboxEvents).toBe(1);
    expect(before.compensationResultIds).toEqual([person.resultId]);
    expect(before.unexpectedOutboxEvents).toBe(0);

    await button(region, decision.reject).click();
    await region.getByRole("textbox").fill("Not this quarter");
    await button(region, decision.confirmReject).click();
    await expect(region.getByRole("status")).toContainText(
      `${person.fullName} was rejected.`,
    );

    const instead = region.getByRole("button", {
      exact: true,
      name: `Approve ${person.fullName} instead`,
    });
    await expectHydrated(instead);
    await instead.click();
    await button(region, decision.confirmApprove).click();

    await expect(region.getByRole("status")).toContainText(
      approved(person.fullName),
    );
    const decided = region.getByRole("list", { name: review.decided.title });
    await expect(decided.getByRole("listitem")).toHaveCount(1);
    await expect(
      decided.getByText(review.decided.approved, { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingReviewEvidence(
      fixture.changeRole.roleId,
    );
    expect(evidence.decisions).toEqual([
      {
        dwellRecorded: true,
        fullName: person.fullName,
        hasCandidacy: false,
        kind: "rejected",
        note: "Not this quarter",
        quickPicks: [],
        supersedesAnother: false,
      },
      {
        dwellRecorded: false,
        fullName: person.fullName,
        hasCandidacy: true,
        kind: "approved",
        note: null,
        quickPicks: [],
        supersedesAnother: true,
      },
    ]);
    expect(evidence.candidacies).toHaveLength(1);
    expect(evidence.candidacies[0]).toMatchObject({
      origin: "autonomous_sourcing",
      state: "cpl_approved",
    });
    expect(evidence.auditActions).toEqual([
      "autonomous_sourcing.result_rejected",
      "autonomous_sourcing.result_approved",
    ]);
    expect(evidence.outboxEvents).toBe(before.outboxEvents);
    expect(evidence.compensationResultIds).toEqual(
      before.compensationResultIds,
    );
    expect(evidence.unexpectedOutboxEvents).toBe(0);
  });

  test("lists an AI-rejected person after the strong and maybe ones and approves them into the Ready pool", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.sampleRole);
    const [strong, maybe, sample, hidden] = fixture.sampleRole.people;
    if (
      strong === undefined ||
      maybe === undefined ||
      sample === undefined ||
      hidden === undefined
    ) {
      throw new Error("The fixture holds four people");
    }
    const before = await readAutonomousSourcingReviewEvidence(
      fixture.sampleRole.roleId,
    );
    expect(before.outboxEvents).toBe(3);
    expect(before.compensationResultIds).toEqual(
      [strong.resultId, maybe.resultId, sample.resultId].sort(),
    );
    expect(before.unexpectedOutboxEvents).toBe(0);

    // Three wait: the strong and the maybe person and the one the judge turned
    // away and the draw picked. The judged-no person it did not pick is never listed.
    await expect(
      region.getByText("3 people are waiting for your decision.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      region.getByText("1 strong, 1 maybe.", { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText("1 AI-rejected person is included as a check.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(region.getByText(hidden.fullName)).toHaveCount(0);
    await expect(
      region.getByRole("heading", { level: 3, name: strong.fullName }),
    ).toBeVisible();
    await expect(
      region.getByText(review.aiRejected, { exact: true }),
    ).toHaveCount(0);

    await expectHydrated(button(region, decision.reject));
    for (const person of [strong, maybe]) {
      await expect(
        region.getByRole("heading", { level: 3, name: person.fullName }),
      ).toBeVisible();
      await button(region, decision.reject).click();
      await button(region, decision.picks.wrong_level).click();
      await button(region, decision.confirmReject).click();
      await expect(region.getByRole("status")).toContainText(
        `${person.fullName} was rejected.`,
      );
    }

    // The AI-rejected person comes last, labelled in words with the reason it is here.
    const card = region.getByRole("article");
    await expect(
      region.getByRole("heading", { level: 3, name: sample.fullName }),
    ).toBeVisible();
    await expect(
      card.getByText(review.aiRejected, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(review.aiRejectedHint, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(review.verdict.no, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(
        "Leads engineers, but the profile shows no payment systems work.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      region.getByText("1 person is waiting for your decision.", {
        exact: true,
      }),
    ).toBeVisible();

    await expectHydrated(button(region, decision.approve));
    await button(region, decision.approve).click();
    await button(region, decision.confirmApprove).click();
    await expect(region.getByRole("status")).toContainText(
      approved(sample.fullName),
    );
    await expect(
      region.getByRole("heading", { name: review.empty.title }),
    ).toBeVisible();
    const decided = region.getByRole("list", { name: review.decided.title });
    await expect(
      decided
        .getByRole("listitem")
        .filter({ hasText: sample.fullName })
        .getByText(review.aiRejected, { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingReviewEvidence(
      fixture.sampleRole.roleId,
    );
    expect(evidence.candidacies).toEqual([
      {
        approveEventSource: "autonomous_sourcing_review_decision",
        fullName: sample.fullName,
        openEventSource: "autonomous_sourcing_result",
        origin: "autonomous_sourcing",
        state: "cpl_approved",
      },
    ]);
    expect(evidence.drawn).toEqual({
      decisions: [
        { fullName: sample.fullName, judgeVerdict: "no", kind: "approved" },
      ],
      results: [{ fullName: sample.fullName, status: "approved" }],
    });
    // The one the draw did not pick stays hidden and was never decided.
    expect(
      evidence.resultStatuses.find((row) => row.fullName === hidden.fullName),
    ).toEqual({ fullName: hidden.fullName, status: "hidden" });
    expect(
      evidence.decisions.map((entry) => [entry.fullName, entry.kind]),
    ).not.toContainEqual([hidden.fullName, expect.anything()]);
    expect(evidence.outboxEvents).toBe(before.outboxEvents);
    expect(evidence.compensationResultIds).toEqual(
      before.compensationResultIds,
    );
    expect(evidence.unexpectedOutboxEvents).toBe(0);
    expect(evidence.campaigns).toBe(0);
    expect(evidence.campaignMemberships).toBe(0);
    expect(evidence.reviewActions).toBe(0);
  });

  test("rejects an AI-rejected person with a reason", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.sampleRejectRole);
    const [sample] = fixture.sampleRejectRole.people;
    if (sample === undefined) throw new Error("The fixture holds one person");
    await expect(
      region.getByRole("heading", { level: 3, name: sample.fullName }),
    ).toBeVisible();
    await expect(
      region.getByText(review.aiRejected, { exact: true }),
    ).toBeVisible();
    await expectHydrated(button(region, decision.reject));

    await button(region, decision.reject).click();
    await expect(button(region, decision.confirmReject)).toBeDisabled();
    await region.getByRole("textbox").fill("The judge was right");
    await button(region, decision.confirmReject).click();

    await expect(region.getByRole("status")).toContainText(
      `${sample.fullName} was rejected.`,
    );
    const decided = region.getByRole("list", { name: review.decided.title });
    const entry = decided
      .getByRole("listitem")
      .filter({ hasText: sample.fullName });
    await expect(
      entry.getByText(review.aiRejected, { exact: true }),
    ).toBeVisible();
    await expect(
      entry.getByText("Note: The judge was right", { exact: true }),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingReviewEvidence(
      fixture.sampleRejectRole.roleId,
    );
    expect(evidence.drawn).toEqual({
      decisions: [
        { fullName: sample.fullName, judgeVerdict: "no", kind: "rejected" },
      ],
      results: [{ fullName: sample.fullName, status: "rejected" }],
    });
    expect(evidence.candidacies).toEqual([]);
  });

  test("says nothing is waiting for a Role with no judged person", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.emptyRole);

    await expect(
      region.getByRole("heading", { name: review.empty.title }),
    ).toBeVisible();
    await expect(
      region.getByText("0 people are waiting for your decision.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(await said(region)).toBe("");
  });

  test("shows where the judge placed each person against the seniority band, in words", async ({
    page,
    seniorityFixture,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, seniorityFixture.seniorityRole);
    const [within, unknown, above, below] =
      seniorityFixture.seniorityRole.people;
    if (
      within === undefined ||
      unknown === undefined ||
      above === undefined ||
      below === undefined
    ) {
      throw new Error("The fixture holds four people");
    }
    const card = region.getByRole("article");
    const seniority = (): Locator =>
      card.getByRole("heading", { name: review.seniority.title }).locator("..");
    const decideAndMoveOn = async (name: string): Promise<void> => {
      await button(region, decision.reject).click();
      await button(region, decision.picks.wrong_level).click();
      await button(region, decision.confirmReject).click();
      await expect(region.getByRole("status")).toContainText(
        `${name} was rejected.`,
      );
    };

    // The strong person is inside the band, and the title's level is named.
    await expect(
      card.getByRole("heading", { level: 3, name: within.fullName }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.fit.within, { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText("Current title reads as Senior.", { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText("The Role aims at Mid-level to Senior.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      card.getByText(review.seniority.aboveHint, { exact: true }),
    ).toHaveCount(0);
    await expectHydrated(button(region, decision.reject));
    await decideAndMoveOn(within.fullName);

    // The maybe person's level is not known, and the card says so in words.
    await expect(
      card.getByRole("heading", { level: 3, name: unknown.fullName }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.fit.unknown, { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.noLevel, { exact: true }),
    ).toBeVisible();
    await decideAndMoveOn(unknown.fullName);

    // The drawn judged-no people follow, one above the band by title and one below it by work history.
    await expect(
      card.getByRole("heading", { level: 3, name: above.fullName }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.fit.above, { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText("Current title reads as Lead or staff.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.aboveHint, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(review.verdict.no, { exact: true }),
    ).toBeVisible();
    await decideAndMoveOn(above.fullName);

    await expect(
      card.getByRole("heading", { level: 3, name: below.fullName }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.fit.below, { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.fromWorkHistory, { exact: true }),
    ).toBeVisible();
    await expect(
      seniority().getByText(review.seniority.belowHint, { exact: true }),
    ).toBeVisible();
    // No number of years, and no age, is drawn in the section.
    expect(await seniority().innerText()).not.toMatch(/\d|years?|age/iu);
  });

  test("says nothing of level for a judgement that recorded none", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const region = await openReview(page, fixture.approveRole);

    await expect(
      region.getByRole("heading", { level: 3, name: /^Approve Avery/u }),
    ).toBeVisible();
    await expect(
      region.getByRole("heading", { name: review.seniority.title }),
    ).toHaveCount(0);
    await expect(
      region.getByText(review.seniority.fit.unknown, { exact: true }),
    ).toHaveCount(0);
  });

  test("fits a phone with no accessibility violations with the seniority of an AI-rejected person in front", async ({
    page,
    seniorityFixture,
  }, testInfo) => {
    const [person] = seniorityFixture.seniorityPhoneRole.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      const region = await openReview(
        page,
        seniorityFixture.seniorityPhoneRole,
      );
      await expect(
        region.getByRole("heading", { level: 3, name: person.fullName }),
      ).toBeVisible();
      const section = region
        .getByRole("heading", { name: review.seniority.title })
        .locator("..");
      await expect(
        section.getByText(review.seniority.fit.above, { exact: true }),
      ).toBeVisible();
      await expect(
        section.getByText("Current title reads as Executive.", { exact: true }),
      ).toBeVisible();
      await expect(
        section.getByText(review.seniority.aboveHint, { exact: true }),
      ).toBeVisible();
      await expectHydrated(button(region, decision.reject));

      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-review-seniority-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-review-seniority-${width}`,
      );
    }
  });

  test("fits a phone with no accessibility violations while a rejection is being written", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const region = await openReview(page, fixture.phoneRole);
    const [person] = fixture.phoneRole.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    await expect(
      region.getByRole("heading", { level: 3, name: person.fullName }),
    ).toBeVisible();
    await expect(
      region.getByRole("heading", { name: "Recent experience" }),
    ).toBeVisible();
    await expectHydrated(button(region, decision.reject));

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-review-card-phone",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "autonomous-sourcing-review-card-phone",
    );

    await button(region, decision.reject).click();
    await button(region, decision.picks.job_hopper).click();
    await expect(button(region, decision.confirmReject)).toBeEnabled();

    // The touch targets are tall enough to press.
    for (const name of [decision.confirmReject, decision.cancel]) {
      const box = await button(region, name).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-review-reject-form-phone",
      page,
      testInfo,
    });
  });

  test("fits a phone with no accessibility violations with an AI-rejected person in front", async ({
    fixture,
    page,
  }, testInfo) => {
    const [sample] = fixture.samplePhoneRole.people;
    if (sample === undefined) throw new Error("The fixture holds one person");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      const region = await openReview(page, fixture.samplePhoneRole);
      await expect(
        region.getByRole("heading", { level: 3, name: sample.fullName }),
      ).toBeVisible();
      await expect(
        region.getByText(review.aiRejected, { exact: true }),
      ).toBeVisible();
      await expect(
        region.getByText(review.aiRejectedHint, { exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("heading", { name: "Recent experience" }),
      ).toBeVisible();
      await expectHydrated(button(region, decision.reject));

      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-review-ai-rejected-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-review-ai-rejected-${width}`,
      );
    }
  });

  test("fits a phone with no accessibility violations once the queue is decided", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const region = await openReview(page, fixture.approveRole);
    const [person] = fixture.approveRole.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    await expectHydrated(button(region, decision.approve));
    await button(region, decision.approve).click();
    await button(region, decision.confirmApprove).click();
    await expect(region.getByRole("status")).toContainText(
      approved(person.fullName),
    );
    await expect(
      region.getByRole("heading", { name: review.empty.title }),
    ).toBeVisible();

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-review-decided-phone",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "autonomous-sourcing-review-decided-phone",
    );
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("has no accessibility violations", async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      const region = await openReview(page, fixture.orderRole);
      await expect(
        region.getByRole("heading", { name: "Recent experience" }),
      ).toBeVisible();

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-review-dark",
        page,
        testInfo,
      });
    });
  });
});
