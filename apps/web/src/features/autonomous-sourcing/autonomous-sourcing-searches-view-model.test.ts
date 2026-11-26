import { describe, expect, it } from "vitest";

import type {
  AutonomousSourcingSearchesCompany,
  AutonomousSourcingSearchesView,
} from "@provena/application";

import { toAutonomousSourcingSearchesView } from "./autonomous-sourcing-searches-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const stored = {
  company: { providerCompanyId: "exa-1", targetCompanyId: id(2) },
  education: null,
  employment: "current",
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer", "Engineering Manager"],
} as const;

const company = (
  overrides: Partial<AutonomousSourcingSearchesCompany>,
): AutonomousSourcingSearchesCompany => ({
  attemptCount: 0,
  companyDomain: "stripe.com",
  companyName: "Stripe",
  cyclePersonaId: id(1),
  persona: null,
  reused: false,
  skipReason: null,
  sourceGroup: "mentioned",
  status: "pending",
  targetCompanyId: id(2),
  versionCount: 0,
  ...overrides,
});

const readyCompany = (
  overrides: Partial<AutonomousSourcingSearchesCompany> = {},
) =>
  company({
    attemptCount: 1,
    persona: {
      createdAt: new Date("2026-11-19T17:02:00.000Z"),
      cycleNumber: 2,
      origin: "agent",
      persona: stored,
      personaVersionId: id(3),
      versionNumber: 2,
    },
    status: "ready",
    versionCount: 2,
    ...overrides,
  });

const view = (
  overrides: Partial<AutonomousSourcingSearchesView> = {},
): AutonomousSourcingSearchesView => ({
  companies: [],
  cycle: {
    cycleId: id(9),
    cycleNumber: 2,
    personasPlannedAt: new Date("2026-11-19T17:00:00.000Z"),
    status: "planning",
    stopReason: null,
  },
  promptAvailable: true,
  truncated: false,
  ...overrides,
});

describe("toAutonomousSourcingSearchesView", () => {
  it("says there are no searches when the Role never ran a cycle", () => {
    expect(
      toAutonomousSourcingSearchesView(view({ cycle: null })),
    ).toMatchObject({
      cycleNumber: null,
      emptyKey: "none",
      ready: [],
      stopReason: null,
    });
  });

  it("says not available when the cycle ended before the prompt was switched on, whatever the list holds", () => {
    const result = toAutonomousSourcingSearchesView(
      view({
        companies: [company({ status: "not_reached" })],
        cycle: {
          cycleId: id(9),
          cycleNumber: 2,
          personasPlannedAt: null,
          status: "completed",
          stopReason: "persona_prompt_unavailable",
        },
        promptAvailable: false,
      }),
    );
    expect(result.emptyKey).toBe("unavailable");
    expect(result.promptAvailable).toBe(false);
    expect(result.stopReason).toBe("persona_prompt_unavailable");
  });

  it("says no company was planned when the cycle has none and was not stopped by the prompt", () => {
    expect(toAutonomousSourcingSearchesView(view()).emptyKey).toBe(
      "noCompanies",
    );
    expect(
      toAutonomousSourcingSearchesView(
        view({
          cycle: {
            cycleId: id(9),
            cycleNumber: 2,
            personasPlannedAt: null,
            status: "completed",
            stopReason: "persona_agent_unavailable",
          },
        }),
      ).emptyKey,
    ).toBe("noCompanies");
  });

  it("projects a ready persona with its version and the cycle that wrote it", () => {
    const result = toAutonomousSourcingSearchesView(
      view({ companies: [readyCompany()] }),
    );
    expect(result.emptyKey).toBeNull();
    expect(result.ready).toEqual([
      {
        cyclePersonaId: id(1),
        domain: "stripe.com",
        name: "Stripe",
        persona: {
          education: null,
          employment: "current",
          experienceMaxYears: 12,
          experienceMinYears: 5,
          locations: ["London"],
          minTenureMonths: 12,
          origin: "agent",
          personaVersionId: id(3),
          rationale: "Senior engineers who run payment systems.",
          titles: ["Staff Engineer", "Engineering Manager"],
          versionNumber: 2,
          writtenAt: "2026-11-19T17:02:00.000Z",
          writtenInCycle: 2,
        },
        reused: false,
        reusedFromCycle: null,
        sourceGroup: "mentioned",
        targetCompanyId: id(2),
        versionCount: 2,
      },
    ]);
  });

  it("keeps an empty location list, an open range, a default tenure and a stated education", () => {
    const result = toAutonomousSourcingSearchesView(
      view({
        companies: [
          readyCompany({
            persona: {
              createdAt: new Date("2026-11-19T17:02:00.000Z"),
              cycleNumber: 2,
              origin: "agent",
              persona: {
                ...stored,
                education: "A degree in computer science",
                experienceYears: { max: null, min: 8 },
                locations: [],
              },
              personaVersionId: id(3),
              versionNumber: 1,
            },
          }),
        ],
      }),
    );
    expect(result.ready[0]!.persona).toMatchObject({
      education: "A degree in computer science",
      experienceMaxYears: null,
      experienceMinYears: 8,
      locations: [],
      minTenureMonths: 12,
    });
  });

  it("names the cycle that wrote a reused persona, and none for a Member's version", () => {
    const reused = toAutonomousSourcingSearchesView(
      view({
        companies: [
          readyCompany({ attemptCount: 0, reused: true }),
          readyCompany({
            attemptCount: 0,
            cyclePersonaId: id(11),
            persona: {
              createdAt: new Date("2026-11-19T17:02:00.000Z"),
              cycleNumber: null,
              origin: "human_edit",
              persona: stored,
              personaVersionId: id(4),
              versionNumber: 3,
            },
            reused: true,
            targetCompanyId: id(12),
            versionCount: 3,
          }),
        ],
      }),
    );
    expect(reused.ready.map((entry) => entry.reusedFromCycle)).toEqual([
      2,
      null,
    ]);
    expect(reused.ready.map((entry) => entry.reused)).toEqual([true, true]);
  });

  it("groups companies by what the cycle did with them", () => {
    const result = toAutonomousSourcingSearchesView(
      view({
        companies: [
          readyCompany(),
          company({ cyclePersonaId: id(21), status: "pending" }),
          company({ cyclePersonaId: id(22), status: "drafting" }),
          company({
            cyclePersonaId: id(23),
            skipReason: "protected_attribute",
            status: "skipped",
          }),
          company({ cyclePersonaId: id(24), status: "not_reached" }),
        ],
        truncated: true,
      }),
    );
    expect(result.ready).toHaveLength(1);
    expect(result.waiting.map((entry) => entry.cyclePersonaId)).toEqual([
      id(21),
      id(22),
    ]);
    expect(result.skipped).toEqual([
      expect.objectContaining({
        cyclePersonaId: id(23),
        reason: "protected_attribute",
      }),
    ]);
    expect(result.notReached.map((entry) => entry.cyclePersonaId)).toEqual([
      id(24),
    ]);
    expect(result.truncated).toBe(true);
  });

  it("carries no claim token and no AI run id", () => {
    const serialized = JSON.stringify(
      toAutonomousSourcingSearchesView(view({ companies: [readyCompany()] })),
    );
    expect(serialized).not.toMatch(/claim|aiRun|attempt/iu);
  });
});
