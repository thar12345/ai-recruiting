import { describe, expect, it } from "vitest";

import {
  confirmRecentContactOverrideRequestSchema,
  sourcingSurfaceResultSchema,
  sourcingSurfaceSnapshotSchema,
} from "../src/sourcing-surface.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const eligible = Object.freeze({
  candidacyId: id("1"),
  currentReviewability: "reviewable" as const,
  currentSuppression: null,
  display: Object.freeze({
    currentCompanyName: "Example Systems",
    currentTitle: "Engineering Lead",
    fullName: "Synthetic Candidate",
    headline: "Builds developer platforms",
    location: "Toronto, Ontario, Canada",
  }),
  eligibility: "eligible" as const,
  evaluationWorkItemId: id("2"),
  exclusionReason: null,
  id: id("3"),
  personId: id("4"),
  profileSnapshotId: id("5"),
  providerRank: 1,
  recentContact: null,
  reviewDisposition: "pending" as const,
});

const recentContact = Object.freeze({
  ...eligible,
  candidacyId: null,
  currentReviewability: "not_reviewable" as const,
  eligibility: "recent_contact" as const,
  evaluationWorkItemId: null,
  exclusionReason: "recent_contact_other_role" as const,
  id: id("6"),
  recentContact: Object.freeze({
    channel: "email" as const,
    checkedAt: "2026-09-08T12:00:00.000Z",
    contactSafetyCheckId: id("7"),
    expectedStateToken: "a".repeat(64),
    messageId: id("8"),
    otherRoleId: id("9"),
    sentAt: "2026-09-01T12:00:00.000Z",
    windowDays: 90 as const,
  }),
  reviewDisposition: "not_reviewable" as const,
});

describe("Sourcing surface contracts", () => {
  it("accepts exact eligible and recent-contact evidence", () => {
    expect(sourcingSurfaceResultSchema.safeParse(eligible).success).toBe(true);
    expect(sourcingSurfaceResultSchema.safeParse(recentContact).success).toBe(
      true,
    );
  });

  it("keeps later suppression separate from immutable eligibility", () => {
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...eligible,
        currentReviewability: "suppressed",
        currentSuppression: { suppressionId: id("10") },
      }).success,
    ).toBe(true);
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...eligible,
        currentReviewability: "reviewable",
        currentSuppression: { suppressionId: id("10") },
      }).success,
    ).toBe(false);
  });

  it("rejects exclusions without exact evidence and aggregate duplicates", () => {
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...recentContact,
        recentContact: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        companyId: id("11"),
        identityConflicts: [],
        results: [eligible, eligible],
        roleId: id("12"),
        run: {
          id: id("13"),
          isLatest: true,
          runNumber: 1,
          source: "crust_search",
          status: "evaluating",
        },
        schemaVersion: 1,
      }).success,
    ).toBe(false);
  });

  it("accepts only bounded canonical identity-conflict evidence", () => {
    const snapshot = {
      companyId: id("11"),
      identityConflicts: [
        { displayName: null, id: id("14"), providerOrdinal: 0 },
        {
          displayName: "Conflicting Synthetic Profile",
          id: id("15"),
          providerOrdinal: 499,
        },
      ],
      results: [],
      roleId: id("12"),
      run: {
        id: id("13"),
        isLatest: true,
        runNumber: 1,
        source: "crust_search",
        status: "evaluating",
      },
      schemaVersion: 1,
    };
    expect(sourcingSurfaceSnapshotSchema.safeParse(snapshot).success).toBe(
      true,
    );
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        ...snapshot,
        identityConflicts: [
          { ...snapshot.identityConflicts[0], providerOrdinal: 500 },
        ],
      }).success,
    ).toBe(false);
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        ...snapshot,
        identityConflicts: [
          { ...snapshot.identityConflicts[0], displayName: " untrimmed " },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires the exact override state token and normalized reason", () => {
    const request = {
      companyId: id("11"),
      contactSafetyCheckId: id("7"),
      expectedStateToken: "a".repeat(64),
      idempotencyKey: id("14"),
      personId: id("4"),
      reason: "Reviewed the prior contact and approved continuation.",
      recentMessageId: id("8"),
      resultId: id("6"),
      roleId: id("12"),
      runId: id("13"),
    };
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse(request).success,
    ).toBe(true);
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse({
        ...request,
        reason: " untrimmed ",
      }).success,
    ).toBe(false);
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse({
        ...request,
        bypassSuppression: true,
      }).success,
    ).toBe(false);
  });
});
