import { describe, expect, it } from "vitest";

import {
  clientContextSourceGroups,
  isClientContextSourceGroup,
  normalizeClientSourceGroupSelection,
} from "../src/index.js";

describe("client context source groups", () => {
  it("pins the six groups the database checks", () => {
    expect(clientContextSourceGroups).toStrictEqual([
      "slack",
      "google_drive",
      "gmail",
      "notion",
      "meeting_notes",
      "other_documents",
    ]);
    expect(Object.isFrozen(clientContextSourceGroups)).toBe(true);
  });

  it("knows a group by exact key", () => {
    expect(isClientContextSourceGroup("gmail")).toBe(true);
    expect(isClientContextSourceGroup("Gmail")).toBe(false);
    expect(isClientContextSourceGroup("dropbox")).toBe(false);
    expect(isClientContextSourceGroup(null)).toBe(false);
    expect(isClientContextSourceGroup(1)).toBe(false);
  });

  it("returns a chosen subset in the canonical order", () => {
    expect(
      normalizeClientSourceGroupSelection(["notion", "slack", "gmail"]),
    ).toStrictEqual({ ok: true, groups: ["slack", "gmail", "notion"] });
    expect(
      normalizeClientSourceGroupSelection([...clientContextSourceGroups]),
    ).toStrictEqual({ ok: true, groups: [...clientContextSourceGroups] });
  });

  it("refuses an empty, unknown, repeated or malformed selection", () => {
    for (const raw of [
      [],
      ["slack", "slack"],
      ["slack", "dropbox"],
      ["SLACK"],
      [null],
      [["slack"]],
      "slack",
      null,
      undefined,
      { 0: "slack", length: 1 },
    ]) {
      expect(normalizeClientSourceGroupSelection(raw)).toStrictEqual({
        ok: false,
      });
    }
  });
});
