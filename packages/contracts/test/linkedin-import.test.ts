import { describe, expect, it } from "vitest";

import {
  linkedInImportMaximumRows,
  linkedInImportRequestOutcomes,
  linkedInImportRowErrorCodes,
  linkedInImportRowOutcomes,
  sourcingScanStopReasons,
} from "../src/index.ts";

describe("LinkedIn import vocabulary", () => {
  it.each([
    ["row outcomes", linkedInImportRowOutcomes],
    ["row error codes", linkedInImportRowErrorCodes],
    ["request outcomes", linkedInImportRequestOutcomes],
  ])("lists each of the %s once", (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
  });

  it("separates in-flight rows from the final outcomes", () => {
    expect(linkedInImportRowOutcomes).toEqual([
      "pending",
      "processing",
      "imported",
      "already_in_role",
      "suppressed",
      "failed",
    ]);
  });

  it("names a stop code for a suppressed row and the profile answers", () => {
    expect(linkedInImportRowErrorCodes).toEqual(
      expect.arrayContaining([
        "suppressed",
        "profile_not_found",
        "profile_redacted",
        "profile_mismatch",
      ]),
    );
  });

  it("caps one import at fifty URLs", () => {
    expect(linkedInImportMaximumRows).toBe(50);
  });

  it("refuses a second import while one is in flight with its own request outcome", () => {
    expect(linkedInImportRequestOutcomes).toContain("import_active");
    expect(linkedInImportRequestOutcomes).toContain("replayed");
  });

  it("ends an import run with its own stop reason", () => {
    expect(sourcingScanStopReasons).toContain("import_complete");
  });
});
