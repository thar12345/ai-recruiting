import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
import {
  approvalTags,
  approveCandidate,
  openApprovalDialog,
  rejectCandidate,
} from "./candidate-decision";
import {
  approvedText,
  candidateCard,
  cardsCopy,
  cardsRegion,
  expectComposerClosed,
  matchesHeading,
  matchesList,
  nearMissesList,
  nearMissToggle,
  openSourcingChat,
  rejectedText,
} from "./sourcing-cards-locators";
import {
  cardsJudgedRequirementLabel,
  exaCardRows,
  seedExaCardsChat,
  seedExaContinuation,
} from "./sourcing-cards-fixture";
import {
  composer,
  hasHorizontalOverflow,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  createSourcingFixture,
  readCandidateApprovalFootprint,
  readCriterionVerdictCorrections,
  settleSourcingRunEvaluation,
  readCandidateDecisionContexts,
  readCandidateRejectionFootprint,
  readNewestApprovalFeedback,
  seedActiveSourcingRun,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const rejection = englishMessages.Product.rejection;

/** A strategy the previous release saved: a plain filter and no checklist, so
 * a chat built on it is read as made with the previous search. */
const crustEraSpec = Object.freeze({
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

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const sixMatches = exaCardRows("Match Person", "match", 6);
const twoNearMisses = exaCardRows("Near Person", "near_miss", 2);

async function cardPosition(page: Page, name: string) {
  const box = await candidateCard(page, name).boundingBox();
  if (box === null) throw new Error(`${name} has no box`);
  return box;
}

test.describe("the Sourcing chat's candidate cards", () => {
  test("renders the cards under the run status with matches and a collapsed near-miss group", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...sixMatches,
      ...twoNearMisses,
    ]);
    await page.setViewportSize({ width: 1280, height: 1800 });

    await openSourcingChat(page, fixture.roleId);

    const region = cardsRegion(page, matchesHeading(6));
    await expect(region).toBeVisible();
    // The cards hang on the run's status entry, not on a line of their own.
    await expect(
      page.locator(`[data-turn-id="${chat.turnId}"]`).getByRole("region", {
        name: matchesHeading(6),
      }),
    ).toHaveCount(1);
    await expect(matchesList(page).getByRole("article")).toHaveCount(6);

    // Two columns on a wide chat: the first two cards share a row.
    const first = await cardPosition(page, "Match Person 1");
    const second = await cardPosition(page, "Match Person 2");
    expect(Math.abs(first.y - second.y)).toBeLessThan(2);
    expect(second.x).toBeGreaterThan(first.x + first.width / 2);

    const toggle = nearMissToggle(page, 2);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(nearMissesList(page)).toHaveCount(0);
    await expectHydrated(toggle);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const nearMisses = nearMissesList(page).getByRole("article");
    await expect(nearMisses).toHaveCount(2);
    await expect(
      nearMissesList(page).getByText(
        cardsCopy.shortfall.replace(
          "{items}",
          `${"Held the current role for two years"} · ${sourcing.results.why.near}`,
        ),
      ),
    ).toHaveCount(2);

    // Narrow, the same cards fall to one column.
    await page.setViewportSize({ width: 390, height: 1800 });
    const narrowFirst = await cardPosition(page, "Match Person 1");
    const narrowSecond = await cardPosition(page, "Match Person 2");
    expect(Math.abs(narrowFirst.x - narrowSecond.x)).toBeLessThan(2);
    expect(narrowSecond.y).toBeGreaterThan(narrowFirst.y);
  });

  test("loads candidate photos only near the viewport and keeps the initials for one that fails", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const photoHost = "https://photos.example.test";
    const brokenSlug = "ada-failing";
    const rows = exaCardRows("Photo Person", "match", 40).map((row, index) => ({
      ...row,
      ...(index === 0 ? { name: "Ada Failing", slug: brokenSlug } : {}),
      photoUrl: `${photoHost}/${index === 0 ? brokenSlug : row.slug}.png`,
    }));
    const lastName = rows[rows.length - 1]!.name;
    const requested = new Set<string>();
    await page.route(`${photoHost}/**`, (route) => {
      const url = route.request().url();
      requested.add(url);
      return url.endsWith(`/${brokenSlug}.png`)
        ? route.fulfill({ status: 404 })
        : route.fulfill({
            body: onePixelPng,
            contentType: "image/png",
            headers: { "access-control-allow-origin": "*" },
          });
    });
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(fixture.roleId, fixture.memberId, rows);
    await page.setViewportSize({ width: 1280, height: 800 });

    await openSourcingChat(page, fixture.roleId);
    // `sourcingCardsPageSize`: the first page renders and Show more adds the rest.
    const firstPage = 25;
    await expect(matchesList(page).getByRole("article")).toHaveCount(firstPage);

    // A photo that loaded proves hydration finished; the preload this replaced
    // asked for every photo at that moment.
    const firstLoaded = candidateCard(page, rows[1]!.name).locator(
      'img[data-slot="avatar-image"][data-status="loaded"]',
    );
    await expect(firstLoaded).toHaveCount(1);
    expect(requested.size).toBeGreaterThan(0);
    expect(requested.size).toBeLessThan(firstPage);
    const requestedAtLoad = requested.size;

    const pageEnd = rows[firstPage - 1]!;
    const pageEndCard = candidateCard(page, pageEnd.name);
    const pageEndPhoto = `${photoHost}/${pageEnd.slug}.png`;
    expect(requested.has(pageEndPhoto)).toBe(false);
    await pageEndCard.scrollIntoViewIfNeeded();
    await expect.poll(() => requested.has(pageEndPhoto)).toBe(true);
    expect(requested.size).toBeGreaterThan(requestedAtLoad);
    await expect(
      pageEndCard.locator(
        'img[data-slot="avatar-image"][data-status="loaded"]',
      ),
    ).toHaveCount(1);

    // The next page's photos load the same way once Show more adds its cards.
    const more = page.getByRole("button", {
      exact: true,
      name: cardsCopy.showMoreMatches,
    });
    await more.scrollIntoViewIfNeeded();
    await expectHydrated(more);
    await more.click();
    await expect(matchesList(page).getByRole("article")).toHaveCount(
      rows.length,
    );
    const lastCard = candidateCard(page, lastName);
    const lastPhoto = `${photoHost}/${rows[rows.length - 1]!.slug}.png`;
    await lastCard.scrollIntoViewIfNeeded();
    await expect.poll(() => requested.has(lastPhoto)).toBe(true);
    await expect(
      lastCard.locator('img[data-slot="avatar-image"][data-status="loaded"]'),
    ).toHaveCount(1);

    // A photo that answers 404 leaves the initials, as an expired signed URL does.
    const brokenCard = candidateCard(page, "Ada Failing");
    await brokenCard.scrollIntoViewIfNeeded();
    await expect(brokenCard.getByText("AF", { exact: true })).toBeVisible();
    await expect(
      brokenCard.locator('img[data-slot="avatar-image"]'),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-cards-photos-1280-axe",
      page,
      testInfo,
    });
  });

  test("shows an Exa candidate's saved profile, not an unavailable one", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(fixture.roleId, fixture.memberId, sixMatches);
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(6))).toBeVisible();

    // The run stored a version 5 profile: the card face reads its location
    // from it, and its history is read when the toggle opens, where an
    // unreadable one would say so.
    const card = candidateCard(page, "Match Person 1");
    await expect(card.getByText("Synthetic City, Nowhere")).toBeVisible();
    await expect(
      card.getByText(sourcing.candidateCard.profileUnavailable),
    ).toHaveCount(0);
    const details = card.getByRole("button", {
      exact: true,
      name: cardsCopy.details,
    });
    await expectHydrated(details);
    const profileRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        `/api/roles/${fixture.roleId}/sourcing/profile`,
    );
    await details.click();
    expect((await profileRead).ok()).toBe(true);
    await expect(
      card.getByRole("heading", { name: sourcing.candidateCard.experience }),
    ).toBeVisible();
    await expect(card.getByText("Synthetic Exa Employer").last()).toBeVisible();
    await expect(card.getByText("Baruch College")).toBeVisible();
    await expect(
      page.getByText(sourcing.candidateCard.profileUnavailable),
    ).toHaveCount(0);
  });

  test("approves and rejects from a chat card and stores where the card sat", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...sixMatches,
      ...twoNearMisses,
    ]);
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(6))).toBeVisible();

    await approveCandidate(
      page,
      candidateCard(page, "Match Person 3").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    await expect(
      candidateCard(page, "Match Person 3").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();

    await rejectCandidate(
      page,
      candidateCard(page, "Match Person 5").getByRole("button", {
        exact: true,
        name: rejection.trigger,
      }),
      rejection.standards.too_senior,
    );
    await expect(
      candidateCard(page, "Match Person 5").getByText(
        rejectedText(rejection.standards.too_senior),
        { exact: true },
      ),
    ).toBeVisible();

    // The decisions are stored with where each card sat: this chat turn, its
    // place among the cards, and the strategy version the run was pinned to.
    const contexts = await readCandidateDecisionContexts(fixture.roleId);
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).toMatchObject({
      schemaVersion: 3,
      view: "chat",
      turnId: chat.turnId,
      cardOrdinal: 3,
      cardsShown: 6,
      band: "match",
      promptVersionId: chat.versionId,
      firstReasonCode: "strong_trajectory",
    });
    expect(contexts[1]).toMatchObject({
      schemaVersion: 3,
      view: "chat",
      turnId: chat.turnId,
      cardOrdinal: 5,
      cardsShown: 6,
      band: "match",
      promptVersionId: chat.versionId,
    });
    const approval = await readNewestApprovalFeedback(fixture.roleId);
    expect(approval?.context).toMatchObject({
      schemaVersion: 3,
      cardOrdinal: 3,
    });
    expect(approval?.linked).toBe(true);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 1,
      reviewActions: 2,
      ready: 1,
    });
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toMatchObject(
      {
        rejectionFeedback: 1,
        rejected: 1,
      },
    );

    // The decisions survive a reload: the stored one is what the card reads.
    await page.reload();
    await expect(
      candidateCard(page, "Match Person 3").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      candidateCard(page, "Match Person 5").getByText(
        rejectedText(rejection.standards.too_senior),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    ).toBeEnabled();
  });

  test("a judged chip's correction is stored with the decision", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 2),
      { judged: true },
    );
    // The judge answers every person "met"; the search was still being judged.
    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: { p1: "met", p2: "met" },
    });
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();

    const card = candidateCard(page, "Match Person 1");
    await expect(
      card.getByText(
        `${cardsJudgedRequirementLabel} · ${sourcing.results.why.verdict.met}`,
      ),
    ).toBeVisible();

    // The Member disagrees with the judge on this person's chip, and the
    // disagreement waits on the card until the decision sends it.
    await card
      .getByRole("button", {
        name: sourcing.results.why.correction.disagreeFor.replace(
          "{label}",
          cardsJudgedRequirementLabel,
        ),
      })
      .click();
    await page
      .getByRole("radio", { name: sourcing.results.why.verdict.not })
      .click();
    await page
      .getByRole("button", { name: sourcing.results.why.correction.done })
      .click();
    expect(await readCriterionVerdictCorrections(fixture.roleId)).toEqual([]);

    await approveCandidate(
      page,
      card.getByRole("button", { exact: true, name: decision.approve }),
    );

    const corrections = await readCriterionVerdictCorrections(fixture.roleId);
    expect(corrections).toHaveLength(1);
    expect(corrections[0]).toMatchObject({
      action: "approve",
      humanVerdict: "not",
      judgeOutcome: "matched",
      sameDecision: true,
    });
    // It is stored beside the chat decision, which keeps its own context.
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({ schemaVersion: 3, view: "chat" }),
    ]);
    await page.reload();
    await expect(
      candidateCard(page, "Match Person 1").getByText(
        sourcing.results.why.correction.stored.replace(
          "{verdict}",
          sourcing.results.why.verdict.not,
        ),
      ),
    ).toBeVisible();
  });

  test("a decision on a superseded run is refused and nothing is written", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      sixMatches,
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(6))).toBeVisible();

    // A newer search completes while this page is open and not polling.
    await seedExaContinuation(
      fixture.roleId,
      fixture.memberId,
      chat.strategyId,
      chat.runId,
      exaCardRows("Newer Person", "match", 1),
    );
    const card = candidateCard(page, "Match Person 2");
    const dialog = await openApprovalDialog(
      page,
      card.getByRole("button", { exact: true, name: decision.approve }),
    );
    await dialog
      .getByRole("button", {
        exact: true,
        name: approvalTags.strong_trajectory,
      })
      .click();
    await dialog
      .getByRole("button", {
        exact: true,
        name: decision.approveDialog.save,
      })
      .click();

    const alert = card.getByRole("alert");
    await expect(alert).toContainText(decision.errors.superseded);
    await expect(
      alert.getByRole("link", { name: decision.errors.supersededLink }),
    ).toBeVisible();
    // The candidate is undecided again, and nothing was stored.
    await expect(
      card.getByRole("button", { exact: true, name: decision.approve }),
    ).toBeVisible();
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([]);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 0,
      reviewActions: 0,
      ready: 0,
    });
  });

  test("a locked Crust-era chat still approves and rejects from its cards and stores a cards-view context", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await seedActiveSourcingRun(
      fixture.roleId,
      fixture.memberId,
      undefined,
      "queued",
    );
    await settleQueuedSourcingRun(fixture.roleId, [
      {
        currentCompanyName: "Ramp",
        currentTitle: "Founding Account Executive",
        fullName: "Legacy Person 1",
        linkedinUrl: "https://www.linkedin.com/in/legacy-person-1",
        providerRank: 1,
      },
      {
        currentCompanyName: "Brex",
        currentTitle: "Founding Account Executive",
        fullName: "Legacy Person 2",
        linkedinUrl: "https://www.linkedin.com/in/legacy-person-2",
        providerRank: 2,
      },
    ]);

    await openSourcingChat(page, fixture.roleId);

    // Locked for messages: the composer is closed and the notice says why.
    await expectComposerClosed(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.components.locked.crustEra,
      ),
    ).toBeVisible();
    // But the people it left undecided can still be decided.
    const first = candidateCard(page, "Legacy Person 1");
    const second = candidateCard(page, "Legacy Person 2");
    await expect(
      first.getByRole("button", { exact: true, name: decision.approve }),
    ).toBeEnabled();
    await approveCandidate(
      page,
      first.getByRole("button", { exact: true, name: decision.approve }),
    );
    await rejectCandidate(
      page,
      second.getByRole("button", { exact: true, name: rejection.trigger }),
      rejection.standards.wrong_industry,
    );

    // No status turn names where these cards sat, so the stored context is the
    // cards view of the page they were read on (version 2), never a made-up
    // turn.
    const contexts = await readCandidateDecisionContexts(fixture.roleId);
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).toMatchObject({
      schemaVersion: 2,
      view: "cards",
      band: "all",
      review: "all",
      tier: "all",
      score: "all",
      company: null,
      page: 1,
      pageSize: 25,
      ordinalOnPage: 1,
    });
    expect(contexts[1]).toMatchObject({
      schemaVersion: 2,
      view: "cards",
      band: "all",
      page: 1,
      pageSize: 25,
      ordinalOnPage: 2,
    });
    for (const context of contexts) {
      expect(context).not.toHaveProperty("turnId");
    }
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 1,
      ready: 1,
    });
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toMatchObject(
      {
        rejectionFeedback: 1,
        rejected: 1,
      },
    );
    await expectComposerClosed(page);
  });

  test("shows the first page of matches and loads each next page in place", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 120),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(120))).toBeVisible();

    await expect(matchesList(page).getByRole("article")).toHaveCount(25);
    await expect(candidateCard(page, "Match Person 26")).toHaveCount(0);
    const more = page.getByRole("button", {
      exact: true,
      name: cardsCopy.showMoreMatches,
    });
    let firstNewCard = 26;
    for (const shown of [50, 75, 100, 120]) {
      await more.scrollIntoViewIfNeeded();
      const pageRead = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          `/api/roles/${fixture.roleId}/sourcing/cards`,
      );
      await expectHydrated(more);
      await more.click();
      expect((await pageRead).ok()).toBe(true);

      await expect(matchesList(page).getByRole("article")).toHaveCount(shown);
      // The same list grew: the first card is still where it was, and focus
      // moved to the first new card.
      await expect(
        candidateCard(page, `Match Person ${firstNewCard}`).getByRole(
          "heading",
          { level: 3 },
        ),
      ).toBeFocused();
      firstNewCard = shown + 1;
    }
    await expect(more).toHaveCount(0);
    await expect(cardsRegion(page, matchesHeading(120))).toBeVisible();
  });

  test("shows the empty state with a shortcut to the composer", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(fixture.roleId, fixture.memberId, []);
    await openSourcingChat(page, fixture.roleId);

    await expect(page.getByText(cardsCopy.empty)).toBeVisible();
    // Nothing to count, so no heading says "0 candidates".
    await expect(
      page.getByRole("heading", { name: /from this search/u }),
    ).toHaveCount(0);
    const changePrompt = page.getByRole("button", {
      exact: true,
      name: cardsCopy.changePrompt,
    });
    await expectHydrated(changePrompt);
    await changePrompt.click();
    await expect(composer(page)).toBeFocused();
  });
});

async function expectReadableAt(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await expectNoAccessibilityViolations({
    attachmentName: name,
    page,
    testInfo,
  });
}

test.describe("the chat's candidate cards in dark mode at phone width", () => {
  test.use({ colorScheme: "dark", viewport: { width: 390, height: 844 } });

  test("the cards in dark mode at phone width keep the decisions and the dialog readable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...exaCardRows("Match Person", "match", 3),
      ...twoNearMisses,
    ]);
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();
    await expectHydrated(nearMissToggle(page, 2));
    await nearMissToggle(page, 2).click();
    await expect(nearMissesList(page).getByRole("article")).toHaveCount(2);
    await expectReadableAt(page, testInfo, "sourcing-cards-dark-390-axe");

    const approvalDialog = await openApprovalDialog(
      page,
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-cards-approve-dialog-dark-390-axe",
      page,
      testInfo,
    });
    await approvalDialog
      .getByRole("button", {
        exact: true,
        name: approvalTags.exact_skill_match,
      })
      .click();
    await approvalDialog
      .getByRole("button", {
        exact: true,
        name: decision.approveDialog.save,
      })
      .click();
    await expect(approvalDialog).toBeHidden();
    await expect(
      candidateCard(page, "Match Person 1").getByText(
        approvedText(approvalTags.exact_skill_match),
        { exact: true },
      ),
    ).toBeVisible();

    await candidateCard(page, "Match Person 2")
      .getByRole("button", { exact: true, name: rejection.trigger })
      .click();
    const rejectDialog = page.getByRole("dialog", { name: rejection.title });
    await expect(rejectDialog).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-cards-reject-dialog-dark-390-axe",
      page,
      testInfo,
    });
    await rejectDialog
      .getByRole("button", { name: rejection.standards.too_junior })
      .click();
    await expect(
      candidateCard(page, "Match Person 2").getByText(
        rejectedText(rejection.standards.too_junior),
        { exact: true },
      ),
    ).toBeVisible();
    await expectReadableAt(
      page,
      testInfo,
      "sourcing-cards-decided-dark-390-axe",
    );
  });
});
