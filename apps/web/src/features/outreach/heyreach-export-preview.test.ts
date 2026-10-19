import { describe, expect, it } from "vitest";
import { parseHeyReachExportPreview } from "./heyreach-export-preview";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const expected = { roleId: id(1), scope: { kind: "campaign" } as const };
const rows = [
  { membershipId: id(2), fullName: "Synthetic Export", kind: "exportable" },
  { membershipId: id(3), fullName: "Missing URL", kind: "no_linkedin_url" },
];
const valid = { outcome: "loaded", ...expected, candidates: rows };
describe("named complete export preview", () => {
  it("keeps named skips and a complete population beyond the Members page", () => {
    const candidates = Array.from({ length: 123 }, (_, index) => ({
      ...rows[0],
      membershipId: id(index + 10),
    }));
    expect(
      parseHeyReachExportPreview({ ...valid, candidates }, expected),
    ).toEqual({ ...valid, candidates });
    expect(parseHeyReachExportPreview(valid, expected)).toEqual(valid);
  });
  it("distinguishes an empty scope from a scope containing only named skips", () => {
    expect(
      parseHeyReachExportPreview({ ...valid, candidates: [] }, expected),
    ).toMatchObject({ outcome: "loaded", candidates: [] });
    expect(
      parseHeyReachExportPreview({ ...valid, candidates: [rows[1]] }, expected),
    ).toMatchObject({ outcome: "loaded", candidates: [rows[1]] });
  });
  it.each([
    null,
    {},
    { outcome: "unavailable" },
    { ...valid, roleId: id(9) },
    { ...valid, scope: { kind: "batch", batchId: id(4) } },
    { ...valid, scope: { kind: "campaign", extra: true } },
    { ...valid, objectPath: "private-path" },
    { ...valid, candidates: [rows[0], rows[0]] },
    { ...valid, candidates: [{ ...rows[0], fullName: " " }] },
    {
      ...valid,
      candidates: [{ ...rows[0], row: { linkedinUrl: "private-url" } }],
    },
    { ...valid, candidates: [{ ...rows[0], kind: "suppressed" }] },
  ])("fails closed on malformed or mismatched results: %j", (value) => {
    expect(parseHeyReachExportPreview(value, expected)).toEqual({
      outcome: "unavailable",
    });
  });
  it("binds explicit member and batch targets exactly", () => {
    const member = {
      roleId: id(1),
      scope: { kind: "member", membershipId: id(2) } as const,
    };
    expect(
      parseHeyReachExportPreview(
        { ...valid, ...member, candidates: [rows[0]] },
        member,
      ).outcome,
    ).toBe("loaded");
    expect(
      parseHeyReachExportPreview({ ...valid, ...member }, member).outcome,
    ).toBe("unavailable");
    const batch = {
      roleId: id(1),
      scope: { kind: "batch", batchId: id(5) } as const,
    };
    expect(
      parseHeyReachExportPreview({ ...valid, ...batch }, batch).outcome,
    ).toBe("loaded");
    expect(
      parseHeyReachExportPreview(
        { ...valid, ...batch, scope: { kind: "batch", batchId: id(6) } },
        batch,
      ).outcome,
    ).toBe("unavailable");
  });
});

it("binds regenerated previews to the exact prior export", () => {
  const expected = {
    roleId: id(1),
    scope: { kind: "export", exportId: id(5) } as const,
  };
  expect(
    parseHeyReachExportPreview({ ...valid, ...expected }, expected).outcome,
  ).toBe("loaded");
  expect(
    parseHeyReachExportPreview(
      { ...valid, ...expected, scope: { kind: "export", exportId: id(6) } },
      expected,
    ).outcome,
  ).toBe("unavailable");
});
