import type {
  SourcingSurfaceResult,
  SourcingSurfaceSnapshot,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  emptySourcingResultsPanel,
  projectSourcingResultsPanel,
} from "./sourcing-results-view";

const ids = {
  candidacy: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  contactSafety: "00000000-0000-4000-8000-000000000014",
  evaluation: "00000000-0000-4000-8000-000000000003",
  message: "00000000-0000-4000-8000-000000000004",
  otherRole: "00000000-0000-4000-8000-000000000005",
  person: "00000000-0000-4000-8000-000000000006",
  proof: "00000000-0000-4000-8000-000000000007",
  result: "00000000-0000-4000-8000-000000000008",
  role: "00000000-0000-4000-8000-000000000009",
  run: "00000000-0000-4000-8000-000000000010",
  snapshot: "00000000-0000-4000-8000-000000000011",
  strategy: "00000000-0000-4000-8000-000000000012",
  suppression: "00000000-0000-4000-8000-000000000013",
} as const;

function result(
  overrides: Partial<SourcingSurfaceResult> = {},
): SourcingSurfaceResult {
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
    evaluationWorkItemId: null,
    exclusionReason: "recent_contact_other_role",
    id: ids.result,
    personId: ids.person,
    profileSnapshotId: ids.snapshot,
    providerRank: 1,
    reviewDisposition: "not_reviewable",
    recentContact: {
      checkedAt: "2026-09-08T16:00:00.000Z",
      channel: "email",
      contactSafetyCheckId: ids.contactSafety,
      expectedStateToken: "a".repeat(64),
      messageId: ids.message,
      otherRoleId: ids.otherRole,
      sentAt: "2026-09-01T12:00:00.000Z",
      windowDays: 90,
    },
    ...overrides,
  };
}

function snapshot(
  row: SourcingSurfaceResult,
  isLatest = true,
): SourcingSurfaceSnapshot {
  return {
    companyId: ids.company,
    identityConflicts: [],
    results: [row],
    roleId: ids.role,
    run: {
      id: ids.run,
      isLatest,
      runNumber: 2,
      source: "crust_search",
      status: "completed",
    },
    schemaVersion: 1,
  };
}

describe("projectSourcingResultsPanel", () => {
  it("keeps readable evidence and only the exact override binding", () => {
    const projected = projectSourcingResultsPanel(snapshot(result()));

    expect(projected).toMatchObject({
      counts: { excluded: 1, reviewable: 0, total: 1 },
      results: [
        {
          displayName: "Alex Rivera",
          exclusionReason: "recent_contact_other_role",
          override: {
            contactSafetyCheckId: ids.contactSafety,
            expectedStateToken: "a".repeat(64),
            recentMessageId: ids.message,
          },
          recentContact: {
            channel: "email",
            messageId: ids.message,
            otherRoleId: ids.otherRole,
          },
        },
      ],
      run: { id: ids.run, isLatest: true, number: 2 },
    });
    expect(JSON.stringify(projected)).not.toContain(ids.snapshot);
    expect(JSON.stringify(projected)).not.toContain(ids.strategy);
  });

  it("retains immutable contact evidence but withdraws override on later suppression", () => {
    const projected = projectSourcingResultsPanel(
      snapshot(
        result({
          currentReviewability: "suppressed",
          currentSuppression: {
            suppressionId: ids.suppression,
          },
        }),
      ),
    );

    expect(projected.results[0]).toMatchObject({
      currentSuppressed: true,
      immutableEligibility: "recent_contact",
      override: null,
      recentContact: { messageId: ids.message },
    });
    expect(JSON.stringify(projected)).not.toContain(ids.suppression);
  });

  it("includes identity conflicts without inventing Person or profile identities", () => {
    const source = snapshot(result());
    const projected = projectSourcingResultsPanel({
      ...source,
      identityConflicts: [
        {
          displayName: null,
          id: ids.proof,
          providerOrdinal: 7,
        },
      ],
    });

    expect(projected).toMatchObject({
      counts: { excluded: 2, reviewable: 0, total: 2 },
      identityConflicts: [
        { displayName: null, id: ids.proof, providerOrdinal: 7 },
      ],
    });
    expect(projected.identityConflicts[0]).not.toHaveProperty("personId");
    expect(projected.identityConflicts[0]).not.toHaveProperty(
      "profileSnapshotId",
    );
    expect(projected.identityConflicts[0]).not.toHaveProperty("candidacyId");
  });

  it("keeps an older Run readable but never exposes its override control", () => {
    expect(
      projectSourcingResultsPanel(snapshot(result(), false)).results[0]
        ?.override,
    ).toBeNull();
  });

  it.each(["cancelled", "failed", "partially_completed"] as const)(
    "keeps a latest %s Run readable without exposing an inactive override",
    (status) => {
      const source = snapshot(result());
      expect(
        projectSourcingResultsPanel({
          ...source,
          run: { ...source.run, status },
        }).results[0]?.override,
      ).toBeNull();
    },
  );

  it("represents a Role with no persisted Run without fabricating counts", () => {
    expect(emptySourcingResultsPanel(ids.role)).toEqual({
      counts: { excluded: 0, reviewable: 0, total: 0 },
      identityConflicts: [],
      results: [],
      roleId: ids.role,
      run: null,
    });
  });
});
