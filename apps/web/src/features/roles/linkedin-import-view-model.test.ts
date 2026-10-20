import { describe, expect, it } from "vitest";

import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import { linkedInImportRowErrorCodes } from "@provena/contracts";

import { toLinkedInImportDisplays } from "./linkedin-import-view-model";

const roleId = "00000000-0000-4000-8000-000000000201";
const runId = "00000000-0000-4000-8000-000000000202";
const strategyId = "00000000-0000-4000-8000-000000000203";
const resultId = "00000000-0000-4000-8000-000000000204";

function row(
  overrides: Partial<LinkedInImportRowView> = {},
): LinkedInImportRowView {
  return {
    band: "match",
    candidacyId: "00000000-0000-4000-8000-000000000205",
    candidacyState: "surfaced",
    eligibility: "eligible",
    errorCode: null,
    exclusionReason: null,
    fullName: "Jane Doe",
    headline: "Sales @ Acme",
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    outcome: "imported",
    resultId,
    reviewDisposition: "pending",
    rowNumber: 1,
    ...overrides,
  };
}

function importView(
  rows: readonly LinkedInImportRowView[],
  overrides: Partial<LinkedInImportView> = {},
): LinkedInImportView {
  return {
    completedAt: "2026-10-19T12:00:00.000Z",
    createdAt: "2026-10-19T11:00:00.000Z",
    failedRowCount: 0,
    importId: "00000000-0000-4000-8000-000000000206",
    importedByName: "Synthetic Operator",
    rowCount: rows.length,
    rows,
    runId,
    runNumber: 4,
    runStatus: "completed",
    status: "completed",
    strategyId,
    succeededRowCount: rows.length,
    ...overrides,
  };
}

function display(rows: readonly LinkedInImportRowView[]) {
  const [first] = toLinkedInImportDisplays(roleId, [importView(rows)]);
  if (first === undefined) throw new Error("fixture");
  return first;
}

describe("toLinkedInImportDisplays row outcomes", () => {
  it("tells an imported, surfaced person apart and links them in Review", () => {
    const [shown] = display([row()]).rows;
    expect(shown).toMatchObject({
      detail: { key: "readyToReview", kind: "outcome" },
      fullName: "Jane Doe",
      inFlight: false,
      profileAddress: "linkedin.com/in/jane-doe",
      retryable: false,
      tone: "success",
    });
    expect(shown?.reviewHref).toContain(`candidate=${resultId}`);
    expect(shown?.reviewHref).toContain(`run=${runId}`);
    expect(shown?.reviewHref).toContain(`thread=${strategyId}`);
    expect(shown?.reviewHref).toContain("step=review");
  });

  it("opens an imported near-miss under its own band, and Hidden under all", () => {
    const near = display([row({ band: "near_miss" })]).rows[0]?.reviewHref;
    const hidden = display([row({ band: "hidden" })]).rows[0]?.reviewHref;
    expect(near).toContain("resultsBand=near_miss");
    expect(hidden).not.toContain("resultsBand");
  });

  it("says a profile is still being judged", () => {
    const [shown] = display([row({ eligibility: "awaiting_judgement" })]).rows;
    expect(shown?.detail).toEqual({ key: "evaluating", kind: "outcome" });
    expect(shown?.tone).toBe("info");
  });

  it.each([
    ["cpl_rejected", "rejected", "neutral"],
    ["cpl_approved", "approved", "success"],
    [null, "evaluating", "info"],
  ] as const)(
    "tells an imported person in state %s as %s",
    (candidacyState, key, tone) => {
      const [shown] = display([row({ candidacyState })]).rows;
      expect(shown?.detail).toEqual({ key, kind: "outcome" });
      expect(shown?.tone).toBe(tone);
      expect(shown?.reviewHref).toBeNull();
    },
  );

  it.each([
    ["surfaced", "alreadyAwaitingReview"],
    ["cpl_rejected", "alreadyRejected"],
    ["cpl_approved", "alreadyApproved"],
    [null, "alreadyInRole"],
  ] as const)(
    "tells a person already on the Role in state %s as %s, never retryable",
    (candidacyState, key) => {
      const [shown] = display([
        row({ candidacyState, outcome: "already_in_role" }),
      ]).rows;
      expect(shown?.detail).toEqual({ key, kind: "outcome" });
      expect(shown?.retryable).toBe(false);
      expect(shown?.tone).toBe("neutral");
    },
  );

  it("tells a suppressed URL apart and never offers it again", () => {
    const [shown] = display([
      row({
        band: null,
        candidacyId: null,
        candidacyState: null,
        errorCode: "suppressed",
        fullName: null,
        headline: null,
        outcome: "suppressed",
        resultId: null,
      }),
    ]).rows;
    expect(shown).toMatchObject({
      detail: { key: "suppressed", kind: "outcome" },
      inFlight: false,
      retryable: false,
      reviewHref: null,
      tone: "warning",
    });
  });

  it.each([
    ["pending", "neutral"],
    ["processing", "info"],
  ] as const)("holds a %s URL in flight", (outcome, tone) => {
    const [shown] = display([
      row({
        band: null,
        candidacyId: null,
        candidacyState: null,
        outcome,
        resultId: null,
      }),
    ]).rows;
    expect(shown).toMatchObject({
      detail: { key: outcome, kind: "outcome" },
      inFlight: true,
      retryable: false,
      tone,
    });
  });

  it.each(linkedInImportRowErrorCodes.filter((code) => code !== "suppressed"))(
    "tells the failure %s with its own words and offers a retry",
    (errorCode) => {
      const [shown] = display([
        row({ errorCode, outcome: "failed", resultId: null }),
      ]).rows;
      expect(shown?.detail.kind).toBe("failure");
      expect(shown?.retryable).toBe(true);
      expect(shown?.tone).toBe("destructive");
    },
  );

  it("tells a failed row with no usable code as an unknown result", () => {
    for (const errorCode of [null, "suppressed"] as const) {
      const [shown] = display([
        row({ errorCode, outcome: "failed", resultId: null }),
      ]).rows;
      expect(shown?.detail).toEqual({ key: "outcomeUnknown", kind: "failure" });
    }
  });
});

describe("toLinkedInImportDisplays imports", () => {
  it("collects only the failed URLs for a retry, never a settled person", () => {
    const shown = display([
      row({ rowNumber: 1 }),
      row({
        errorCode: "profile_not_found",
        linkedinUrl: "https://www.linkedin.com/in/gone",
        outcome: "failed",
        resultId: null,
        rowNumber: 2,
      }),
      row({ outcome: "already_in_role", rowNumber: 3 }),
      row({
        errorCode: "provider_timeout",
        linkedinUrl: "https://www.linkedin.com/in/slow",
        outcome: "failed",
        resultId: null,
        rowNumber: 4,
      }),
    ]);
    expect(shown.retryUrls).toEqual([
      "https://www.linkedin.com/in/gone",
      "https://www.linkedin.com/in/slow",
    ]);
    expect(shown.failedCount).toBe(2);
    expect(shown.summary).toEqual({
      alreadyInRoleCount: 1,
      failedCount: 2,
      importedCount: 1,
      suppressedCount: 0,
    });
  });

  it("counts settled rows and flags an import still running", () => {
    const [shown] = toLinkedInImportDisplays(roleId, [
      importView(
        [row(), row({ outcome: "pending", resultId: null, rowNumber: 2 })],
        { runStatus: "running", status: "processing" },
      ),
    ]);
    expect(shown?.inFlight).toBe(true);
    expect(shown?.settledCount).toBe(1);
    expect(shown?.rowCount).toBe(2);
  });

  it.each([
    [{ runStatus: "queued", status: "completed" }, true],
    [{ runStatus: "evaluating", status: "completed" }, false],
    [{ runStatus: "completed", status: "pending" }, true],
    [{ runStatus: "completed", status: "completed" }, false],
  ] as const)("reads %j as inFlight %s", (statuses, expected) => {
    const [shown] = toLinkedInImportDisplays(roleId, [
      importView([row()], statuses),
    ]);
    expect(shown?.inFlight).toBe(expected);
  });

  it("links the whole import's run in Review and keeps who ran it and when", () => {
    const shown = display([row()]);
    expect(shown.runHref).toContain(`run=${runId}`);
    expect(shown.runHref).toContain(`thread=${strategyId}`);
    expect(shown.runNumber).toBe(4);
    expect(shown.importedByName).toBe("Synthetic Operator");
    expect(shown.createdAt).toBe("2026-10-19T11:00:00.000Z");
    expect(shown.completedAt).toBe("2026-10-19T12:00:00.000Z");
  });

  it("carries a missing imported-by name as null", () => {
    const [shown] = toLinkedInImportDisplays(roleId, [
      importView([row()], { importedByName: null }),
    ]);
    expect(shown?.importedByName).toBeNull();
  });

  it("keeps the order it was given", () => {
    const shown = toLinkedInImportDisplays(roleId, [
      importView([row()], { importId: "00000000-0000-4000-8000-0000000000b1" }),
      importView([row()], { importId: "00000000-0000-4000-8000-0000000000b2" }),
    ]);
    expect(shown.map((entry) => entry.importId)).toEqual([
      "00000000-0000-4000-8000-0000000000b1",
      "00000000-0000-4000-8000-0000000000b2",
    ]);
  });
});
