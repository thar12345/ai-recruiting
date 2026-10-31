import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { approveCandidate } from "./candidate-decision";
import {
  candidateCard,
  cardsRegion,
  matchesHeading,
  nearMissToggle,
  openSourcingChat,
} from "./sourcing-cards-locators";
import {
  exaCardRows,
  seedExaCardsChat,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  composer,
  hasHorizontalOverflow,
  sendButton,
  sendMessage,
  sourcingWorkspace,
  transcript,
} from "./sourcing-chat-locators";
import {
  approveCurrentSourcingVersion,
  createSourcingFixture,
  readCandidacyFootprintByFullName,
  readCandidateDecisionContexts,
  seedSourcingStrategy,
  settleLinkedInImport,
  settleSourcingRunEvaluation,
  suppressLinkedInProfileForRole,
  withOwnerClient,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const imports = sourcing.components.import;
const decision = sourcing.results.decision;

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

const sophia = "Sophia Armitano";
const sophiaUrl = "https://www.linkedin.com/in/sophia-armitano";
const caseyUrl = "https://www.linkedin.com/in/casey-offtitle";
const blockedUrl = "https://www.linkedin.com/in/blocked-person";
const missingUrl = "https://www.linkedin.com/in/missing-person";

const searchRows: readonly ExaCardRow[] = [
  { band: "match", name: sophia, slug: "sophia-armitano" },
  { band: "match", name: "Riley Searchmate", slug: "riley-searchmate" },
];

function monthsAgo(months: number): Readonly<{
  precision: "day";
  value: string;
}> {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

/** A profile the provider returns for an import, held its current role for
 * `tenureMonths`: the persona asks for two years, so 40 months is a Match and
 * 3 months falls short. */
function importedProfile(
  fullName: string,
  tenureMonths: number,
): Omit<SourcingRunResultFixtureRow, "linkedinUrl" | "providerRank"> {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    employment: {
      current: [
        {
          employerName: "Ramp",
          startDate: monthsAgo(tenureMonths),
          title: "Account Executive",
        },
      ],
    },
    fullName,
    headline: "Account Executive at Ramp",
    profileSchemaVersion: 4,
  };
}

/** The Import action of the composer, named with the count. */
function importButton(page: Page, count: number): Locator {
  return page.getByRole("button", {
    exact: true,
    name: `Import ${String(count)} ${count === 1 ? "profile" : "profiles"}`,
  });
}

/** One import's entry in the transcript, oldest first. */
function importEntry(page: Page, index = 0): Locator {
  return transcript(page)
    .getByRole("region", { name: /^Manual LinkedIn import, run \d+$/u })
    .nth(index);
}

function importRow(entry: Locator, text: string | RegExp): Locator {
  return entry.getByRole("listitem").filter({ hasText: text });
}

/** Presses Import and waits for the action's own answer. */
async function pressImport(page: Page, count: number): Promise<void> {
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await importButton(page, count).click();
  expect((await answered).ok()).toBe(true);
}

test.describe("importing LinkedIn profiles through the composer (PRO-491)", () => {
  test("offers Import for pasted URLs, records each URL's outcome as cards in the chat and retries only the failed one", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(300_000);
    const memberId = syntheticSession.ids.memberId;
    const fixture = await createSourcingFixture(memberId);
    // A persona with a finished search, approved: the chat can import.
    const chat = await seedExaCardsChat(fixture.roleId, memberId, searchRows);
    await approveCurrentSourcingVersion(chat.strategyId);
    await suppressLinkedInProfileForRole(
      fixture.roleId,
      memberId,
      "Blocked Person",
      "blocked-person",
    );

    // Sophia is found by the search and approved for the Role.
    await page.setViewportSize({ width: 1280, height: 1800 });
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();
    await approveCandidate(
      page,
      candidateCard(page, sophia).getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, sophia),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });

    // Nothing offers Import until the draft is only profile URLs.
    await expect(importButton(page, 1)).toHaveCount(0);
    await composer(page).fill(`Who is ${sophiaUrl}?`);
    await expect(sendButton(page)).toBeEnabled();
    await expect(page.getByRole("button", { name: /^Import/u })).toHaveCount(0);

    // Six tokens, one repeated and one with a tracking suffix: five profiles.
    await composer(page).fill(
      [
        sophiaUrl,
        "linkedin.com/in/Jordan-Importer/?utm_source=share",
        caseyUrl,
        blockedUrl,
        missingUrl,
        "https://www.linkedin.com/in/jordan-importer",
      ].join("\n"),
    );
    await expect(importButton(page, 5)).toBeEnabled();
    // Send stays, as the secondary action, to ask the agent about them.
    await expect(
      page.getByRole("button", { exact: true, name: imports.sendInstead }),
    ).toBeEnabled();
    await testInfo.attach("composer-import-1280", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    await pressImport(page, 5);

    // The request is stored and shown while the worker has done nothing yet:
    // every URL waits, the draft is cleared, and nothing was decided.
    const entry = importEntry(page);
    await expect(entry.getByText("0 of 5 processed")).toBeVisible();
    await expect(importRow(entry, "missing-person")).toContainText(
      imports.outcome.pending,
    );
    await expect(composer(page)).toHaveValue("");
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, sophia),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });

    // A second import while one is in flight is refused and keeps the draft.
    await composer(page).fill(missingUrl);
    await pressImport(page, 1);
    await expect(
      page.getByRole("alert").filter({ hasText: imports.errors.importActive }),
    ).toBeVisible();
    await expect(composer(page)).toHaveValue(missingUrl);
    await composer(page).fill("");

    // The worker settles each URL on its own step. Sophia is already on the
    // Role and the blocked person is suppressed, so neither is fetched.
    const settled = await settleLinkedInImport(fixture.roleId, [
      { kind: "stopped" },
      { kind: "imported", row: importedProfile("Jordan Importer", 40) },
      { kind: "imported", row: importedProfile("Casey Offtitle", 3) },
      { kind: "stopped" },
      { errorCode: "profile_not_found", kind: "failed" },
    ]);
    expect(settled.claims).toEqual([
      "duplicate",
      "row",
      "row",
      "suppressed",
      "row",
    ]);
    expect(settled.completion).toBe("completed");

    // The page follows the import by itself: the status poll sees it finish and
    // refreshes the chat, with no reload, so the entry moves from progress to
    // its summary and the cards arrive.
    const done = importEntry(page);
    await expect(
      done.getByText(
        "2 imported · 1 already on this role · 1 suppressed · 1 failed",
      ),
    ).toBeVisible({ timeout: 20_000 });

    // The imported people are cards under the import's own heading, the one
    // who fell short in the near-miss group; the URLs that were not imported
    // are a list with each reason in words.
    await expect(cardsRegion(page, "2 imported profiles")).toBeVisible();
    await expect(candidateCard(page, "Jordan Importer")).toBeVisible();
    const toggle = nearMissToggle(page, 1);
    await toggle.click();
    await expect(candidateCard(page, "Casey Offtitle")).toBeVisible();
    await expect(importRow(done, "sophia-armitano")).toContainText(
      imports.outcome.alreadyApproved,
    );
    await expect(importRow(done, "blocked-person")).toContainText(
      imports.outcome.suppressed,
    );
    await expect(importRow(done, "missing-person")).toContainText(
      imports.failed.profileNotFound,
    );
    await expect(
      done.getByRole("list", { name: imports.listLabel }),
    ).toBeVisible();
    // Neither the approved person nor anyone else was duplicated or reset.
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, sophia),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Jordan Importer"),
    ).toMatchObject({ candidacies: 1, state: "surfaced" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Casey Offtitle"),
    ).toMatchObject({ candidacies: 1, state: "surfaced" });
    await testInfo.attach("import-entry-1280", {
      body: await done.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Approving is the Member's own decision, stored with the page the card
    // sat on because an import hangs on no turn.
    await approveCandidate(
      page,
      candidateCard(page, "Jordan Importer").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Jordan Importer"),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Casey Offtitle"),
    ).toMatchObject({ state: "surfaced" });
    const contexts = await readCandidateDecisionContexts(fixture.roleId);
    expect(contexts).toHaveLength(2);
    expect(contexts[1]).toMatchObject({
      band: "match",
      schemaVersion: 2,
      view: "cards",
    });

    // Retry re-submits only the failed URL, as a new import.
    const retry = done.getByRole("button", {
      exact: true,
      name: "Retry 1 failed URL",
    });
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await retry.click();
    expect((await answered).ok()).toBe(true);
    await expect(
      importEntry(page, 1).getByText("0 of 1 processed"),
    ).toBeVisible();

    const retried = await settleLinkedInImport(fixture.roleId, [
      { kind: "imported", row: importedProfile("Missing Person", 40) },
    ]);
    expect(retried.claims).toEqual(["row"]);
    expect(retried.completion).toBe("completed");
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    // The earlier import keeps its record, and no one who succeeded the first
    // time was fetched or created again.
    await expect(
      importEntry(page, 0).getByText(
        "2 imported · 1 already on this role · 1 suppressed · 1 failed",
      ),
    ).toBeVisible();
    await expect(
      importEntry(page, 1).getByText(
        "1 imported · 0 already on this role · 0 suppressed · 0 failed",
      ),
    ).toBeVisible();
    await expect(candidateCard(page, "Missing Person")).toBeVisible();
    for (const name of [sophia, "Jordan Importer", "Casey Offtitle"]) {
      expect(
        (await readCandidacyFootprintByFullName(fixture.roleId, name))
          .candidacies,
      ).toBe(1);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(await sourcingWorkspace(page)).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await testInfo.attach("import-entry-390", {
      body: await importEntry(page, 0).screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-linkedin-import-axe-results",
      include: '[data-slot="import-entry"]',
      page,
      testInfo,
    });
  });

  test("a URL with other words sends to the agent and a locked chat offers no import", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const memberId = syntheticSession.ids.memberId;
    const fixture = await createSourcingFixture(memberId);
    const chat = await seedExaCardsChat(fixture.roleId, memberId, searchRows);
    await approveCurrentSourcingVersion(chat.strategyId);

    // A URL beside any other word is a message to the agent, not an import.
    await openSourcingChat(page, fixture.roleId);
    const question = `Who is ${sophiaUrl} and where did she work before?`;
    await composer(page).fill(question);
    await expect(page.getByRole("button", { name: /^Import/u })).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
    await sendMessage(page, fixture.roleId, question);
    await expect(transcript(page).getByText(question)).toBeVisible();
    await expect(importEntry(page)).toHaveCount(0);

    // A chat made with the previous search is read-only: nothing is typed, so
    // nothing is offered, and the hint says an import starts a new persona.
    const legacy = await createSourcingFixture(memberId);
    const crust = await seedSourcingStrategy(
      legacy.roleId,
      memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await approveCurrentSourcingVersion(crust.strategyId);
    await openSourcingChat(page, legacy.roleId);
    await expect(composer(page)).toBeDisabled();
    await expect(page.getByText(sourcing.chat.notEditableLocked)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Import/u })).toHaveCount(0);
  });

  test("an import whose judging ran out keeps its people, says they were not scored and offers Try again", async ({
    page,
    syntheticSession,
  }) => {
    test.setTimeout(300_000);
    const memberId = syntheticSession.ids.memberId;
    const fixture = await createSourcingFixture(memberId);
    // A judged persona: its requirement is one only the judge can decide.
    const chat = await seedExaCardsChat(
      fixture.roleId,
      memberId,
      exaCardRows("Judged Search", "match", 2),
      { judged: true },
    );
    await settleSourcingRunEvaluation(fixture.roleId);
    await approveCurrentSourcingVersion(chat.strategyId);
    await openSourcingChat(page, fixture.roleId);
    await composer(page).fill(
      "https://www.linkedin.com/in/judged-import-person",
    );
    await pressImport(page, 1);
    const settled = await settleLinkedInImport(fixture.roleId, [
      { kind: "imported", row: importedProfile("Judged Import Person", 40) },
    ]);
    expect(settled.completion).toBe("evaluating");

    // While the judge has not finished, the person reads Scoring….
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    const entry = importEntry(page);
    await expect(
      candidateCard(page, "Judged Import Person").getByText(
        sourcing.results.status.scoring,
      ),
    ).not.toHaveCount(0);

    // The run then ends with its judging unfinished, as the finaliser ends it.
    await withOwnerClient("pro-491-import-scoring-failed", async (owner) => {
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        `update app.sourcing_runs
         set status = 'failed'::app.run_status,
           failure_code = 'sourcing_scoring_incomplete',
           completed_at = coalesce(completed_at, now())
         where id = $1::uuid`,
        [settled.runId],
      );
      await owner.query("commit");
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await expect(entry.getByText(imports.judgingIncomplete)).toBeVisible();
    await expect(
      entry.getByRole("button", {
        exact: true,
        name: sourcing.components.runStatus.tryAgain,
      }),
    ).toBeVisible();
    // The person is still a card, and it says it was not scored: one static
    // line, never a Scoring… that tells the Member judging is under way.
    const card = candidateCard(page, "Judged Import Person");
    await expect(card).toBeVisible();
    await expect(
      card.getByText(sourcing.results.status.scoringIncomplete, {
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      entry.getByText(sourcing.results.status.scoring, { exact: true }),
    ).toHaveCount(0);
    await expect(entry.locator("svg.lucide-loader-circle")).toHaveCount(0);
  });
});
