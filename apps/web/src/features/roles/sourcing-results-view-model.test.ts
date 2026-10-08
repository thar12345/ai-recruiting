// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  parseSourcingResultsPage,
  sourcingResultsHref,
  sourcingResultsQuerySignature,
  toSourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

const defaults = {
  page: 1,
  pageSize: 25,
  company: null,
  tier: "all",
  score: "all",
  band: "all",
} as const;

describe("Sourcing results URL", () => {
  it("defaults to 25 and resets legacy cursors", () => {
    expect(parseSourcingResultsPage({})).toEqual(defaults);
    expect(
      parseSourcingResultsPage({ resultsAfter: "75", resultsBefore: "10" }),
    ).toEqual(defaults);
    expect(
      parseSourcingResultsPage({ resultsAfter: "75", resultsPage: "3" }),
    ).toEqual({ ...defaults, page: 3 });
  });
  it.each(["50", "100"])("accepts size %s", (size) => {
    expect(parseSourcingResultsPage({ resultsPageSize: size }).pageSize).toBe(
      Number(size),
    );
  });
  it.each(["1", "2", "3", "not_fully_scored"])("accepts Tier %s", (tier) => {
    expect(parseSourcingResultsPage({ resultsTier: tier }).tier).toBe(tier);
  });
  it.each(["80_plus", "50_to_80", "below_50"])("accepts Score %s", (score) => {
    expect(parseSourcingResultsPage({ resultsScore: score }).score).toBe(score);
  });
  it.each(["match", "near_miss"])(
    "accepts Band %s and forces Tier to all alongside it (S1, PRO-300)",
    (band) => {
      const parsed = parseSourcingResultsPage({
        resultsBand: band,
        resultsTier: "2",
      });
      expect(parsed.band).toBe(band);
      expect(parsed.tier).toBe("all");
    },
  );
  it("ignores an unrecognized Band value", () => {
    expect(parseSourcingResultsPage({ resultsBand: "bogus" }).band).toBe("all");
  });
  it("retains a valid unknown company token without treating it as All", () => {
    expect(
      parseSourcingResultsPage({ resultsCompany: "name:missing company" })
        .company,
    ).toBe("name:missing company");
    expect(
      parseSourcingResultsPage({ resultsCompany: "unknown" }).company,
    ).toBe("unknown");
  });
  it.each([
    { resultsPage: "-1" },
    { resultsPage: "+2" },
    { resultsPage: "1.2" },
    { resultsPage: "1e4" },
    { resultsPage: ["2", "3"] },
    { resultsPageSize: "75" },
    { resultsPageSize: ["25", "100"] },
    { resultsTier: "4" },
    { resultsTier: ["1", "2"] },
    { resultsScore: "50" },
    { resultsScore: ["80_plus", "below_50"] },
    { resultsCompany: "name:" },
    { resultsCompany: "name: Leading" },
    { resultsCompany: "name:bad\ncompany" },
    { resultsCompany: ["name:a", "name:b"] },
  ])("normalizes one malformed selector %j", (raw) => {
    expect(parseSourcingResultsPage(raw)).toEqual(defaults);
  });
  it("caps a syntactically valid huge page at the SQL integer bound", () => {
    expect(
      parseSourcingResultsPage({ resultsPage: "9".repeat(200) }).page,
    ).toBe(2_147_483_647);
  });
  it("pins the loaded run and preserves independent params in one URL builder", () => {
    const href = sourcingResultsHref(
      "role-1",
      "reviewRunsBefore=3&resultsAfter=25&run=old",
      {
        page: 4,
        pageSize: 50,
        company: "name:ramp",
        tier: "2",
        score: "50_to_80",
        band: "all",
      },
      "new",
    );
    expect(href).toBe(
      "/roles/role-1/sourcing?reviewRunsBefore=3&run=new&resultsPage=4&resultsPageSize=50&resultsCompany=name%3Aramp&resultsTier=2&resultsScore=50_to_80",
    );
    expect(sourcingResultsHref("role-1", "", defaults)).toBe(
      "/roles/role-1/sourcing",
    );
    expect(
      sourcingResultsHref("role-1", "run=old&resultsPage=4", defaults, "old"),
    ).toBe("/roles/role-1/sourcing?run=old");
  });
  it("emits resultsBand and never resultsTier alongside a chosen band (S1, PRO-300)", () => {
    const href = sourcingResultsHref("role-1", "", {
      ...defaults,
      band: "near_miss",
      tier: "2",
    });
    expect(href).toBe("/roles/role-1/sourcing?resultsBand=near_miss");
  });
  it("keeps the chat in the URL and pins it beside a pinned run (PRO-327)", () => {
    // A chat already in the URL is never touched, whatever else changes.
    expect(
      sourcingResultsHref(
        "role-1",
        "thread=chat-a&resultsPage=4",
        defaults,
        "run-a",
        "chat-b",
      ),
    ).toBe("/roles/role-1/sourcing?thread=chat-a&run=run-a");
    // A pinned run with no chat in the URL pins the chat the run belongs to.
    expect(sourcingResultsHref("role-1", "", defaults, "run-a", "chat-a")).toBe(
      "/roles/role-1/sourcing?run=run-a&thread=chat-a",
    );
    // Nothing is pinned unless asked.
    expect(
      sourcingResultsHref("role-1", "", defaults, undefined, "chat-a"),
    ).toBe("/roles/role-1/sourcing?thread=chat-a");
  });
  it("does not match a signature across chats (PRO-327)", () => {
    expect(sourcingResultsQuerySignature({ thread: "chat-a" })).not.toBe(
      sourcingResultsQuerySignature(new URLSearchParams("thread=chat-b")),
    );
    expect(sourcingResultsQuerySignature({ thread: "chat-a" })).toBe(
      sourcingResultsQuerySignature(new URLSearchParams("thread=chat-a")),
    );
  });
  it("matches server and live URL signatures only for the same results state", () => {
    expect(sourcingResultsQuerySignature({ run: "r", resultsPage: "2" })).toBe(
      sourcingResultsQuerySignature(new URLSearchParams("resultsPage=2&run=r")),
    );
    expect(sourcingResultsQuerySignature({ resultsPage: "2" })).not.toBe(
      sourcingResultsQuerySignature(new URLSearchParams("resultsPage=3")),
    );
  });
});

describe("toSourcingResultsView", () => {
  it("preserves run-wide summary and exact evaluated score on a filtered row", () => {
    const view = toSourcingResultsView({
      ok: true,
      companyOptions: [{ value: "name:ramp", label: "Ramp" }],
      pagination: {
        page: 2,
        pageSize: 25,
        totalCount: 26,
        totalPages: 2,
        rangeStart: 26,
        rangeEnd: 26,
        hasPrevious: true,
        hasNext: false,
      },
      rows: [
        {
          alsoIn: null,
          resultId: "33333333-3333-4333-8333-333333333333",
          candidacyId: null,
          currentCompanyName: "Ramp",
          currentTitle: "AE",
          eligibility: "eligible",
          evaluationKind: "judgement",
          evaluatedScore: 79.9999,
          fullName: "Jane Doe",
          fullyScored: true,
          headline: null,
          linkedinUrl: null,
          matchRank: 26,
          matchScore: 79.9999,
          providerRank: 26,
          rankingReason: "Saved evidence",
          tier: 2,
          band: null,
          checklistEvidence: null,
          displayedScore: 79.9999,
          scoringState: null,
          notFullyScored: false,
          signalScores: {
            criteria: [],
            facts: {
              tenure: {
                averageMonths: null,
                currentMonths: null,
                employers: 0,
              },
              trajectory: { label: "unknown", promotions: 0, spanMonths: null },
            },
            judgementPending: 1,
            schemaVersion: 1,
          },
        },
      ],
      run: {
        batchSize: 200,
        completedAt: new Date("2026-09-18T09:12:00.000Z"),
        createdAt: new Date("2026-09-18T09:10:00.000Z"),
        failureCode: null,
        eligibleCount: 124,
        scoredCount: 124,
        missingCount: 0,
        evaluationJobId: null,
        id: "22222222-2222-4222-8222-222222222222",
        judgementCriteriaCount: 1,
        netNewCount: 124,
        returnedCount: 124,
        runNumber: 2,
        status: "completed",
        kind: "legacy",
        matchCount: 0,
        nearMissCount: 0,
        hiddenCount: 0,
        pendingJudgementCount: 0,
      },
    });
    expect(view).toMatchObject({
      outcome: "loaded",
      pagination: { page: 2, rangeStart: 26 },
      companyOptions: [{ value: "name:ramp" }],
      rows: [
        {
          evaluatedScore: 79.9999,
          evaluationKind: "judgement",
          notFullyScored: false,
          scoringState: null,
          tier: 2,
        },
      ],
      run: { eligibleCount: 124, pendingJudgementCount: 0 },
    });
  });
});
