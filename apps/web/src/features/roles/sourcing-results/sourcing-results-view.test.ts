import type { SourcingRunResultsPage } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  emptySourcingResultsPanel,
  parseExplicitRunId,
  parseSourcingResultsPage,
  projectSourcingResultsPanel,
} from "./sourcing-results-view";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const ids = {
  candidacy: id("1"),
  company: id("2"),
  contactSafety: id("3"),
  message: id("4"),
  otherRole: id("5"),
  person: id("6"),
  result: id("7"),
  role: id("8"),
  run: id("9"),
  snapshot: id("10"),
  strategy: id("11"),
  suppression: id("12"),
} as const;

const absent = (fieldId: string) => ({
  availability: "absent" as const,
  fieldId,
  value: null,
});

function candidate(
  overrides: Partial<
    Extract<SourcingRunResultsPage["rows"][number], { kind: "candidate" }>
  > = {},
): Extract<SourcingRunResultsPage["rows"][number], { kind: "candidate" }> {
  return {
    candidacyId: null,
    currentReviewability: "not_reviewable",
    currentSuppression: null,
    display: {
      currentCompanyName: "Acme",
      currentTitle: "VP Sales",
      fullName: "Alex Rivera",
      headline: "Revenue leader",
      location: "Austin, Texas",
    },
    eligibility: "recent_contact",
    evaluation: { outcome: "not_applicable" },
    exclusionReason: "recent_contact_other_role",
    id: ids.result,
    kind: "candidate",
    personId: ids.person,
    profile: {
      collections: {
        currentEmploymentTruncated: false,
        educationTruncated: false,
        pastEmploymentTruncated: false,
      },
      currentEmployment: [],
      education: [],
      pastEmployment: [],
      photoState: "unavailable",
      profileSummary: absent("basic_profile.profile_summary"),
    },
    profileSnapshotId: ids.snapshot,
    providerRank: 1,
    recentContact: {
      channel: "email",
      checkedAt: "2026-09-08T16:00:00.000Z",
      contactSafetyCheckId: ids.contactSafety,
      expectedStateToken: "a".repeat(64),
      messageId: ids.message,
      otherRoleId: ids.otherRole,
      sentAt: "2026-09-01T12:00:00.000Z",
      windowDays: 90,
    },
    reviewDisposition: "not_reviewable",
    ...overrides,
  };
}

function page(
  rows: SourcingRunResultsPage["rows"] = [candidate()],
  isLatest = true,
): SourcingRunResultsPage {
  return {
    company: { id: ids.company, name: "Acme" },
    page: {
      number: 1,
      size: 50,
      totalPages: rows.length > 0 ? 1 : 0,
      totalRows: rows.length,
    },
    role: { id: ids.role, title: "VP Sales" },
    rows,
    run: {
      companyBrainVersionId: null,
      completedAt: "2026-09-08T17:00:00.000Z",
      completionRevision: 1,
      createdAt: "2026-09-08T16:00:00.000Z",
      failureCode: null,
      id: ids.run,
      isLatest,
      provenance: {
        companyBrainCurrent: false,
        roleBrainCurrent: true,
        strategyCurrent: true,
      },
      requestedBatchSize: 100,
      roleBrainVersionId: ids.role,
      runNumber: 2,
      source: "crust_search",
      startedAt: "2026-09-08T16:01:00.000Z",
      status: "completed",
      strategyVersionId: ids.strategy,
    },
    schemaVersion: 1,
  };
}

describe("projectSourcingResultsPanel", () => {
  it("keeps readable evidence and only the exact override binding", () => {
    const projected = projectSourcingResultsPanel(page(), null);
    expect(projected).toMatchObject({
      companyName: "Acme",
      results: [
        {
          displayName: "Alex Rivera",
          exclusionReason: "recent_contact_other_role",
          override: {
            contactSafetyCheckId: ids.contactSafety,
            expectedStateToken: "a".repeat(64),
            recentMessageId: ids.message,
          },
        },
      ],
      run: { id: ids.run, isLatest: true, number: 2 },
    });
  });

  it("withdraws override on later suppression and on historical Runs", () => {
    const suppressed = projectSourcingResultsPanel(
      page([
        candidate({
          currentReviewability: "suppressed",
          currentSuppression: { suppressionId: ids.suppression },
        }),
      ]),
      null,
    );
    expect(suppressed.results[0]).toMatchObject({
      currentSuppressed: true,
      override: null,
    });
    expect(
      projectSourcingResultsPanel(page([candidate()], false), null).results[0]
        ?.override,
    ).toBeNull();
  });

  it("keeps identity conflicts separate from Person identities", () => {
    const projected = projectSourcingResultsPanel(
      page([
        {
          displayName: null,
          id: id("13"),
          kind: "identity_conflict",
          providerOrdinal: 7,
        },
      ]),
      null,
    );
    expect(projected.identityConflicts[0]).toEqual({
      displayName: null,
      id: id("13"),
      providerOrdinal: 7,
    });
    expect(projected.identityConflicts[0]).not.toHaveProperty("personId");
  });

  it("does not turn an explicit malformed Run into latest", () => {
    expect(parseExplicitRunId(undefined)).toEqual({
      explicit: false,
      runId: null,
    });
    expect(parseExplicitRunId("bad")).toEqual({ explicit: true, runId: null });
    expect(parseExplicitRunId(ids.run)).toEqual({
      explicit: true,
      runId: ids.run,
    });
    expect(parseSourcingResultsPage(["2"])).toBe(1);
    expect(parseSourcingResultsPage("2")).toBe(2);
  });

  it("represents no persisted Run without fabricating totals", () => {
    expect(emptySourcingResultsPanel(ids.role)).toMatchObject({
      companyName: null,
      progress: null,
      results: [],
      run: null,
    });
  });
});
