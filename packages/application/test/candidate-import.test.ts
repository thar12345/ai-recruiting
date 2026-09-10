import { describe, expect, it, vi } from "vitest";
import { buildSourcingEvaluationInput } from "@provena/domain";

import {
  buildSuppliedCandidateImportProfile,
  commitCandidateImport,
  decideCandidateImportLookup,
  loadCandidateImports,
  resolveCandidateImportRow,
  type CandidateImportCommandStore,
  type CandidateImportReadStore,
  type CandidateImportLookupPort,
} from "../src/candidate-import.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const actor = { actorAuthUserId: id("1"), actorMemberId: id("2") };
const row = {
  company: "Analytical Engines",
  fullName: "Ada Lovelace",
  linkedInUrl: "linkedin.com/in/ada-lovelace",
  location: "London",
  profileText: "Built the first published algorithm.",
  title: "Mathematician",
} as const;

describe("candidate import application boundary", () => {
  it("builds honest limited import evidence from substantive supplied fields", () => {
    const profile = buildSuppliedCandidateImportProfile(row);

    expect(profile).not.toBeNull();
    expect(profile).toMatchObject({
      evidenceScope: "import",
      fullName: {
        sourceFieldId: "basic_profile.full_name",
        value: "Ada Lovelace",
      },
      profileSummary: {
        sourceFieldId: "basic_profile.profile_summary",
        value: "Built the first published algorithm.",
      },
      providerPersonId: { availability: "not_requested", value: null },
    });
  });

  it("feeds supplied import evidence through the same closed scoring projection", () => {
    const profile = buildSuppliedCandidateImportProfile(row);
    if (profile === null) throw new Error("fixture failed");
    expect(
      profile.currentEmployment.every((item) => item.scope === "current"),
    ).toBe(true);
    expect(profile.pastEmployment.every((item) => item.scope === "past")).toBe(
      true,
    );
    const built = buildSourcingEvaluationInput(
      {
        ...profile,
        currentEmployment: profile.currentEmployment.map((item) => ({
          ...item,
          scope: "current" as const,
        })),
        pastEmployment: profile.pastEmployment.map((item) => ({
          ...item,
          scope: "past" as const,
        })),
      },
      {
        schemaVersion: 1,
        items: [
          {
            id: "professional_evidence",
            ordinal: 0,
            effect: "positive",
            magnitude: 3,
            weightLabel: "high",
            hardConstraintFilterIds: [],
            label: "Professional evidence",
            description: "Evidence of relevant professional work.",
          },
        ],
      },
      { promptUtf8ByteCount: 100, manifestUtf8ByteCount: 100 },
    );
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error("Supplied import must be scoreable");
    expect(built.value.input.professionalEvidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldId: "basic_profile.skills",
          availability: "not_requested",
          valueJson: null,
        }),
        expect.objectContaining({
          fieldId: "basic_profile.honors",
          availability: "not_requested",
          valueJson: null,
        }),
        expect.objectContaining({
          fieldId: "basic_profile.certifications",
          availability: "not_requested",
          valueJson: null,
        }),
      ]),
    );
    expect(built.value.canonicalJson).not.toContain(row.fullName);
    expect(built.value.canonicalJson).not.toContain(row.linkedInUrl);
  });

  it("never creates fallback evidence for a URL alone", () => {
    expect(
      buildSuppliedCandidateImportProfile({
        company: null,
        fullName: null,
        linkedInUrl: row.linkedInUrl,
        location: null,
        profileText: null,
        title: null,
      }),
    ).toBeNull();
  });

  it("requires complete cardinality and exact identity before auto-selection", () => {
    const profile = buildSuppliedCandidateImportProfile(row);
    expect(profile).not.toBeNull();
    if (profile === null) throw new Error("fixture failed");

    expect(
      decideCandidateImportLookup(row, {
        candidates: [profile],
        cursorState: "provider_exhausted",
        outcome: "found",
        totalCount: 2,
      }),
    ).toEqual({ outcome: "ambiguous" });
    expect(
      decideCandidateImportLookup(row, {
        candidates: [profile],
        cursorState: "provider_exhausted",
        outcome: "found",
        totalCount: 1,
      }),
    ).toMatchObject({ outcome: "matched", profile });
    expect(
      decideCandidateImportLookup(
        { ...row, company: "A different company" },
        {
          candidates: [profile],
          cursorState: "provider_exhausted",
          outcome: "found",
          totalCount: 1,
        },
      ),
    ).toEqual({ outcome: "identity_conflict" });
  });
  it("refuses a supplied LinkedIn identity that differs from or is absent in the returned profile", () => {
    const profile = buildSuppliedCandidateImportProfile(row);
    if (profile === null) throw new Error("fixture failed");
    for (const value of ["https://linkedin.com/in/a-different-person", null]) {
      expect(
        decideCandidateImportLookup(row, {
          outcome: "found",
          totalCount: 1,
          cursorState: "provider_exhausted",
          candidates: [
            {
              ...profile,
              professionalNetworkProfileUrl:
                value === null
                  ? {
                      availability: "absent",
                      sourceFieldId:
                        profile.professionalNetworkProfileUrl.sourceFieldId,
                      truncation: null,
                      value: null,
                    }
                  : {
                      availability: "present",
                      sourceFieldId:
                        profile.professionalNetworkProfileUrl.sourceFieldId,
                      truncation: null,
                      value,
                    },
            },
          ],
        }),
      ).toEqual({ outcome: "identity_conflict" });
    }
  });

  it("distinguishes not-found fallback, URL repair and provider failure", () => {
    expect(
      decideCandidateImportLookup(row, {
        candidates: [],
        cursorState: "provider_exhausted",
        outcome: "found",
        totalCount: 0,
      }),
    ).toMatchObject({
      outcome: "not_found",
      profile: { evidenceScope: "import" },
    });
    expect(
      decideCandidateImportLookup(
        {
          company: null,
          fullName: null,
          linkedInUrl: row.linkedInUrl,
          location: null,
          profileText: null,
          title: null,
        },
        {
          candidates: [],
          cursorState: "provider_exhausted",
          outcome: "found",
          totalCount: 0,
        },
      ),
    ).toEqual({ outcome: "needs_information" });
    expect(decideCandidateImportLookup(row, { outcome: "failed" })).toEqual({
      outcome: "provider_unavailable",
    });
  });

  it("does not dispatch a URL-only row and records the named zero-cost blocker", async () => {
    const provider: CandidateImportLookupPort = {
      lookupExactNameAndCompany: vi.fn(),
    };

    await expect(
      resolveCandidateImportRow(provider, {
        company: null,
        fullName: null,
        linkedInUrl: row.linkedInUrl,
        location: null,
        profileText: null,
        title: null,
      }),
    ).resolves.toMatchObject({
      errorCode: "url_lookup_release_blocked",
      profile: null,
      profileChecksum: null,
      receipt: {
        endpoint: "profile",
        maximumCreditsMilli: 0,
        providerDispatched: false,
        requestCardinality: 1,
        usageOutcome: "not_dispatched",
      },
      resolution: "needs_information",
    });
    expect(provider.lookupExactNameAndCompany).not.toHaveBeenCalled();
  });

  it("turns provider exceptions into unavailable evidence, never not-found", async () => {
    const provider: CandidateImportLookupPort = {
      lookupExactNameAndCompany: vi.fn(async () => {
        throw new Error("synthetic provider timeout");
      }),
    };

    await expect(
      resolveCandidateImportRow(provider, row),
    ).resolves.toMatchObject({
      errorCode: "provider_unavailable",
      profile: null,
      receipt: {
        endpoint: "search",
        maximumCreditsMilli: 60,
        providerDispatched: true,
        requestCardinality: 2,
        usageOutcome: "unknown",
      },
      resolution: "provider_unavailable",
    });
    expect(provider.lookupExactNameAndCompany).toHaveBeenCalledOnce();
  });

  it("validates commit requests before reaching the store", async () => {
    const commitCandidateImportMock = vi.fn();
    const store: CandidateImportCommandStore = {
      commitCandidateImport: commitCandidateImportMock,
    };

    await expect(
      commitCandidateImport(store, {
        ...actor,
        artifact: null,
        correlationId: id("3"),
        idempotencyKey: id("4"),
        inputSha256: "a".repeat(64),
        roleId: id("5"),
        rows: [{ normalized: row, raw: {}, rowNumber: 1 }],
        selectionSha256: "b".repeat(64),
        source: "candidate_csv",
      }),
    ).resolves.toEqual({ outcome: "validation" });
    expect(commitCandidateImportMock).not.toHaveBeenCalled();
  });

  it("fails closed when a workspace does not match the contract", async () => {
    const store: CandidateImportReadStore = {
      loadCandidateImports: vi.fn().mockResolvedValue({
        outcome: "ready",
        workspace: { schemaVersion: 1 },
      }),
    };

    await expect(
      loadCandidateImports(store, { ...actor, roleId: id("5") }),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});
