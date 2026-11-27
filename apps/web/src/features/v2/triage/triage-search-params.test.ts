import { describe, expect, it } from "vitest";

import { parseV2TriageSearchParams } from "./triage-search-params";

describe("parseV2TriageSearchParams", () => {
  it("opens on Held with no focus by default", () => {
    expect(parseV2TriageSearchParams({})).toEqual({
      focus: { companyId: null, roleId: null },
      view: "held",
    });
  });

  it("reads the company, role and view", () => {
    expect(
      parseV2TriageSearchParams({
        company: "string",
        role: "pe",
        view: "answered",
      }),
    ).toEqual({
      focus: { companyId: "string", roleId: "pe" },
      view: "answered",
    });
  });

  it("ignores an unknown company or view", () => {
    expect(
      parseV2TriageSearchParams({ company: "nope", view: "auto" }),
    ).toEqual({ focus: { companyId: null, roleId: null }, view: "held" });
  });

  it("drops a role that belongs to another company", () => {
    expect(
      parseV2TriageSearchParams({ company: "northwind", role: "fe" }).focus,
    ).toEqual({ companyId: "northwind", roleId: null });
  });

  it("lets a role alone imply its company", () => {
    expect(parseV2TriageSearchParams({ role: "hod" }).focus).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("ignores repeated values", () => {
    expect(
      parseV2TriageSearchParams({ company: ["string", "lumen"] }).focus,
    ).toEqual({ companyId: null, roleId: null });
  });
});
