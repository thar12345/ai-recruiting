import { describe, expect, it } from "vitest";
import { parseCampaignPublicationRequest } from "@provena/domain";
import {
  candidate,
  candidateId,
  published,
  publishRoleId,
  readyCandidate,
} from "@/test/publish-selection-fixture";
import {
  parsePublishConfirmation,
  parsePublishReadyPool,
  toPublishReadyPool,
} from "./publish-selection-state";

const request = parseCampaignPublicationRequest({
  roleId: publishRoleId,
  candidacyIds: [candidateId(1), candidateId(2)],
  idempotencyKey: candidateId(999),
});
if (request === null) throw new Error("Invalid fixture request");

describe("Publish selection read boundary", () => {
  it("retains all 501 rows and the exact protected order, stripping unused identifiers", () => {
    const rows = Array.from({ length: 501 }, (_, index) =>
      readyCandidate(501 - index),
    );
    const result = toPublishReadyPool({ outcome: "loaded", rows });
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("Expected pool");
    expect(result.rows.map((row) => row.candidacyId)).toEqual(
      rows.map((row) => row.candidacyId),
    );
    expect(Object.keys(result.rows[0]!)).not.toContain("personId");
    expect(Object.keys(result.rows[0]!)).not.toContain("email");
  });
  it.each(["manual", "complaint", "future_unknown"])(
    "keeps %s suppression disabled without fabricating a known reason",
    (reason) => {
      const result = toPublishReadyPool({
        outcome: "loaded",
        rows: [
          readyCandidate(1, {
            suppression: {
              id: candidateId(900),
              reason,
              addedByName: null,
              addedAt: new Date("2026-09-07T10:00:00Z"),
            },
          }),
        ],
      });
      expect(result).toMatchObject({
        outcome: "loaded",
        rows: [
          {
            suppression: {
              reason: reason === "future_unknown" ? "unavailable" : reason,
              addedByName: null,
              addedAt: "2026-09-07T10:00:00.000Z",
            },
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain(candidateId(900));
    },
  );
  it.each(["sourcing", "autonomous_sourcing"] as const)(
    "maps the %s origin of a pool row",
    (origin) => {
      const result = toPublishReadyPool({
        outcome: "loaded",
        rows: [readyCandidate(1, { origin })],
      });
      expect(result).toMatchObject({ outcome: "loaded", rows: [{ origin }] });
    },
  );
  it.each([
    { ...candidate(1), origin: "other" },
    { ...candidate(1), origin: undefined },
    { ...candidate(1), origin: null },
  ])("refuses a pool row whose origin is unknown or missing", (row) => {
    expect(parsePublishReadyPool({ outcome: "loaded", rows: [row] })).toEqual({
      outcome: "unavailable",
    });
  });
  it.each([
    null,
    {},
    { outcome: "loaded", rows: [candidate(1), candidate(1)] },
    {
      outcome: "loaded",
      rows: [{ ...candidate(1), email: "synthetic@example.invalid" }],
    },
    {
      outcome: "loaded",
      rows: [
        {
          ...candidate(1),
          suppression: {
            reason: "manual",
            addedAt: "yesterday",
            addedByName: null,
          },
        },
      ],
    },
  ])("refuses an unreadable pool as one whole operand", (input) => {
    expect(parsePublishReadyPool(input)).toEqual({ outcome: "unavailable" });
  });
  it("distinguishes an empty pool from a failed read", () => {
    expect(parsePublishReadyPool({ outcome: "loaded", rows: [] })).toEqual({
      outcome: "loaded",
      rows: [],
    });
    expect(toPublishReadyPool({ outcome: "unavailable" })).toEqual({
      outcome: "unavailable",
    });
  });
});

describe("publication response certainty", () => {
  it.each(["published", "replayed"])(
    "accepts coherent %s evidence",
    (outcome) => {
      expect(
        parsePublishConfirmation({ ...published(request), outcome }, request),
      ).toMatchObject({ outcome, publishedCount: 2 });
    },
  );
  it("accepts named partial and all-excluded outcomes only for the pinned selection", () => {
    const exclusions = {
      schemaVersion: 1,
      excluded: [{ candidacyId: candidateId(1), reason: "suppressed" }],
    };
    expect(
      parsePublishConfirmation(
        { ...published(request), publishedCount: 1, exclusions },
        request,
      ).outcome,
    ).toBe("published");
    expect(
      parsePublishConfirmation(
        {
          outcome: "nothing_published",
          exclusions: {
            schemaVersion: 1,
            excluded: [
              ...exclusions.excluded,
              { candidacyId: candidateId(2), reason: "not_in_ready_pool" },
            ],
          },
        },
        request,
      ).outcome,
    ).toBe("nothing_published");
  });
  it.each([
    null,
    {},
    { outcome: "published" },
    { ...published(request), publishedCount: 1 },
    {
      outcome: "nothing_published",
      exclusions: { schemaVersion: 1, excluded: [] },
    },
    {
      ...published(request),
      publishedCount: 1,
      exclusions: {
        schemaVersion: 1,
        excluded: [{ candidacyId: candidateId(3), reason: "suppressed" }],
      },
    },
    { outcome: "client_review_required", raw: "unexpected" },
  ])(
    "never equates malformed or contradictory receipts with no commit",
    (input) => {
      expect(parsePublishConfirmation(input, request)).toEqual({
        outcome: "outcome_unknown",
      });
    },
  );
  it.each([
    "client_review_required",
    "role_brain_not_approved",
    "check_unavailable",
    "campaign_archived",
    "role_not_found",
    "campaign_not_found",
    "invalid_request",
    "actor_forbidden",
    "idempotency_conflict",
    "precommit_unavailable",
    "outcome_unknown",
  ])("preserves explicit %s evidence", (outcome) => {
    expect(parsePublishConfirmation({ outcome }, request)).toEqual({ outcome });
  });
});
