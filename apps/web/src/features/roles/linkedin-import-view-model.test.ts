import { describe, expect, it } from "vitest";

import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import { linkedInImportRowErrorCodes } from "@provena/contracts";

import { toLinkedInImportDisplays } from "./linkedin-import-view-model";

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
    failureCode: null,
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
  const [first] = toLinkedInImportDisplays([importView(rows)]);
  if (first === undefined) throw new Error("fixture");
  return first;
}

describe("toLinkedInImportDisplays row outcomes", () => {
  it.each([
    ["surfaced", null],
    ["cpl_rejected", null],
    ["cpl_approved", null],
    [null, "awaiting_judgement"],
  ] as const)(
    "tells an imported person in state %s as imported: a card, not a line",
    (candidacyState, eligibility) => {
      const [shown] = display([
        row({ candidacyState, eligibility: eligibility ?? "eligible" }),
      ]).rows;
      expect(shown).toMatchObject({
        detail: { kind: "imported" },
        inFlight: false,
        profileAddress: "linkedin.com/in/jane-doe",
        retryable: false,
        url: "https://www.linkedin.com/in/jane-doe",
      });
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
    });
  });

  it.each(["pending", "processing"] as const)(
    "holds a %s URL in flight",
    (outcome) => {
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
      });
    },
  );

  it.each(linkedInImportRowErrorCodes.filter((code) => code !== "suppressed"))(
    "tells the failure %s with its own words and offers a retry",
    (errorCode) => {
      const [shown] = display([
        row({ errorCode, outcome: "failed", resultId: null }),
      ]).rows;
      expect(shown?.detail.kind).toBe("failure");
      expect(shown?.retryable).toBe(true);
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
    const [shown] = toLinkedInImportDisplays([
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
    const [shown] = toLinkedInImportDisplays([importView([row()], statuses)]);
    expect(shown?.inFlight).toBe(expected);
  });

  it("keeps the run, who ran the import and when", () => {
    const shown = display([row()]);
    expect(shown.runId).toBe(runId);
    expect(shown.strategyId).toBe(strategyId);
    expect(shown.runNumber).toBe(4);
    expect(shown.importedByName).toBe("Synthetic Operator");
    expect(shown.createdAt).toBe("2026-10-19T11:00:00.000Z");
  });

  it.each([
    ["queued", "imported", false],
    ["running", "imported", false],
    ["evaluating", "imported", true],
    ["completed", "imported", true],
    ["completed", "failed", false],
    ["completed", "already_in_role", false],
    ["failed", "imported", false],
  ] as const)(
    "reads a %s run with a %s row as showing cards: %s",
    (runStatus, outcome, expected) => {
      const [shown] = toLinkedInImportDisplays([
        importView([row({ outcome })], { runStatus }),
      ]);
      expect(shown?.showsCards).toBe(expected);
    },
  );

  it.each([
    ["sourcing_scoring_incomplete", true, true],
    ["workflow_retries_exhausted", false, false],
    [null, false, false],
  ] as const)(
    "reads a failed run with code %s as scoring incomplete %s, showing its cards %s",
    (failureCode, scoringIncomplete, showsCards) => {
      const [shown] = toLinkedInImportDisplays([
        importView([row()], {
          failureCode,
          runStatus: "failed",
          status: "failed",
        }),
      ]);
      expect(shown?.scoringIncomplete).toBe(scoringIncomplete);
      expect(shown?.showsCards).toBe(showsCards);
      expect(shown?.inFlight).toBe(false);
    },
  );

  it("shows no cards for a scoring-incomplete run that imported no one", () => {
    const [shown] = toLinkedInImportDisplays([
      importView([row({ outcome: "failed", errorCode: "profile_not_found" })], {
        failureCode: "sourcing_scoring_incomplete",
        runStatus: "failed",
      }),
    ]);
    expect(shown?.scoringIncomplete).toBe(true);
    expect(shown?.showsCards).toBe(false);
  });

  it("carries a missing imported-by name as null", () => {
    const [shown] = toLinkedInImportDisplays([
      importView([row()], { importedByName: null }),
    ]);
    expect(shown?.importedByName).toBeNull();
  });

  it("keeps the order it was given", () => {
    const shown = toLinkedInImportDisplays([
      importView([row()], { importId: "00000000-0000-4000-8000-0000000000b1" }),
      importView([row()], { importId: "00000000-0000-4000-8000-0000000000b2" }),
    ]);
    expect(shown.map((entry) => entry.importId)).toEqual([
      "00000000-0000-4000-8000-0000000000b1",
      "00000000-0000-4000-8000-0000000000b2",
    ]);
  });
});
