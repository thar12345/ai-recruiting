import { describe, expect, it } from "vitest";

import type {
  RoleCandidateFoundBy,
  RoleCandidateRow,
  RoleCandidatesSummary,
} from "@provena/application";
import { candidatePipelineStates } from "@provena/domain";

import englishMessages from "../../../messages/en.json";
import {
  candidatePipelineStateBadgeVariant,
  candidatePipelineStateCopyKey,
  candidatesHref,
  moreFilterStates,
  parseCandidatesPage,
  parseCandidatesStateFilter,
  primaryFilterStates,
  toCandidateFoundByView,
  toRoleCandidatesView,
} from "./role-candidates-view-model";

const roleId = "11111111-1111-4111-8111-111111111111";
const stateCopy = englishMessages.Product.Role.candidates.states;

describe("pipeline state copy", () => {
  it("names every pipeline state with a key in the catalog", () => {
    expect(Object.keys(candidatePipelineStateCopyKey).sort()).toEqual([
      ...candidatePipelineStates,
    ]);
    for (const state of candidatePipelineStates) {
      expect(stateCopy).toHaveProperty(candidatePipelineStateCopyKey[state]);
    }
  });

  it("gives every pipeline state a badge variant", () => {
    expect(Object.keys(candidatePipelineStateBadgeVariant).sort()).toEqual([
      ...candidatePipelineStates,
    ]);
  });

  it("offers each state once, either as a chip or in the menu", () => {
    expect([...primaryFilterStates, ...moreFilterStates].sort()).toEqual([
      ...candidatePipelineStates,
    ]);
  });
});

describe("parseCandidatesStateFilter", () => {
  it.each(candidatePipelineStates)("accepts %s", (state) => {
    expect(parseCandidatesStateFilter(state)).toBe(state);
  });

  it.each([
    undefined,
    "",
    "all",
    "cplApproved",
    "CPL_APPROVED",
    " surfaced",
    "surfaced,replied",
    ["surfaced"],
    ["surfaced", "replied"],
  ])("reads %j as no filter", (value) => {
    expect(parseCandidatesStateFilter(value)).toBeNull();
  });
});

describe("parseCandidatesPage", () => {
  it.each([
    ["1", 1],
    ["2", 2],
    ["40", 40],
    ["9999999", 9_999_999],
  ])("reads %s as page %i", (value, page) => {
    expect(parseCandidatesPage(value)).toBe(page);
  });

  it.each([
    undefined,
    "",
    "0",
    "-1",
    "01",
    "1.5",
    "abc",
    "10000000",
    "1e3",
    ["2"],
  ])("falls back to page one for %j", (value) => {
    expect(parseCandidatesPage(value)).toBe(1);
  });
});

describe("candidatesHref", () => {
  it("is the bare tab address without a filter or page", () => {
    expect(candidatesHref(roleId, null, 1)).toBe(`/roles/${roleId}/candidates`);
  });

  it("carries the state filter", () => {
    expect(candidatesHref(roleId, "cpl_approved", 1)).toBe(
      `/roles/${roleId}/candidates?state=cpl_approved`,
    );
  });

  it("carries the page from the second onward", () => {
    expect(candidatesHref(roleId, null, 2)).toBe(
      `/roles/${roleId}/candidates?candidatesPage=2`,
    );
    expect(candidatesHref(roleId, "replied", 3)).toBe(
      `/roles/${roleId}/candidates?state=replied&candidatesPage=3`,
    );
  });
});

describe("toRoleCandidatesView", () => {
  const stateCounts = Object.fromEntries(
    candidatePipelineStates.map((state) => [state, 0]),
  ) as unknown as RoleCandidatesSummary["stateCounts"];
  const summary: RoleCandidatesSummary = {
    filteredTotal: 120,
    limit: 50,
    offset: 50,
    pageCount: 3,
    roleId,
    stateCounts: { ...stateCounts, in_sequence: 120 },
    total: 120,
  };
  const row: RoleCandidateRow = {
    candidacyId: "22222222-2222-4222-8222-222222222222",
    currentCompanyName: null,
    currentState: "in_sequence",
    currentTitle: "Designer",
    foundBy: null,
    fullName: "Ada Pipeline",
    linkedinOnly: true,
    lockVersion: "4",
    origin: "sourcing",
    personId: "33333333-3333-4333-8333-333333333333",
    score: "12.3456",
    stateSince: new Date("2026-10-01T09:30:00Z"),
    tier: 3,
  };

  it("derives the page from the offset and keeps the counts", () => {
    const view = toRoleCandidatesView(summary, [row], "in_sequence");

    expect(view).toMatchObject({
      activeState: "in_sequence",
      filteredTotal: 120,
      page: 2,
      pageCount: 3,
      roleId,
      total: 120,
    });
    expect(view.stateCounts.in_sequence).toBe(120);
  });

  it("maps a row to what the table draws and nothing else", () => {
    const view = toRoleCandidatesView(summary, [row], null);

    expect(view.rows).toEqual([
      {
        candidacyId: row.candidacyId,
        currentCompanyName: null,
        currentTitle: "Designer",
        foundBy: { kind: "none" },
        fullName: "Ada Pipeline",
        linkedinOnly: true,
        score: 12.3456,
        state: "in_sequence",
        tier: 3,
      },
    ]);
  });

  it("names the chat that found a row", () => {
    const foundBy: RoleCandidateFoundBy = {
      source: "crust_search",
      threadId: "44444444-4444-4444-8444-444444444444",
      threadNumber: 2,
      title: "SDRs from competitors",
    };
    const view = toRoleCandidatesView(summary, [{ ...row, foundBy }], null);

    expect(view.rows[0]?.foundBy).toEqual({
      kind: "chat",
      threadId: foundBy.threadId,
      title: "SDRs from competitors",
    });
  });

  it("maps the origin of a row to its found-by and nothing else", () => {
    const view = toRoleCandidatesView(
      summary,
      [{ ...row, origin: "autonomous_sourcing" }],
      null,
    );

    expect(view.rows[0]).toEqual({
      candidacyId: row.candidacyId,
      currentCompanyName: null,
      currentTitle: "Designer",
      foundBy: { kind: "autonomous" },
      fullName: "Ada Pipeline",
      linkedinOnly: true,
      score: 12.3456,
      state: "in_sequence",
      tier: 3,
    });
  });

  it("keeps an unscored row unscored", () => {
    const view = toRoleCandidatesView(
      summary,
      [{ ...row, score: null, tier: null }],
      null,
    );

    expect(view.rows[0]).toMatchObject({ score: null, tier: null });
  });
});

describe("found-by", () => {
  const threadId = "44444444-4444-4444-8444-444444444444";
  const found = (
    source: RoleCandidateFoundBy["source"],
    title: string | null,
  ): RoleCandidateFoundBy => ({ source, threadId, threadNumber: 3, title });

  it.each([
    ["no search", null, { kind: "none" }],
    [
      "a titled search",
      found("crust_search", "SDRs"),
      { kind: "chat", threadId, title: "SDRs" },
    ],
    [
      "an untitled search",
      found("exa_search", null),
      { kind: "chat", threadId, title: null },
    ],
    [
      "a titled import",
      found("linkedin_url_import", "Import chat"),
      { kind: "chat", threadId, title: "Import chat" },
    ],
    [
      "an untitled import",
      found("linkedin_url_import", null),
      { kind: "import" },
    ],
  ] as const)("reads %s", (_name, foundBy, expected) => {
    expect(toCandidateFoundByView(foundBy, "sourcing")).toEqual(expected);
  });

  it.each([
    ["no search", null],
    ["a titled search", found("crust_search", "SDRs")],
    ["a titled import", found("linkedin_url_import", "Import chat")],
  ] as const)(
    "reads an autonomous candidacy as autonomous even with %s",
    (_name, foundBy) => {
      expect(toCandidateFoundByView(foundBy, "autonomous_sourcing")).toEqual({
        kind: "autonomous",
      });
    },
  );
});
