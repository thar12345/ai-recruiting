import { describe, expect, it } from "vitest";

import { parseSourcingSearchParams } from "./sourcing-focus";

describe("parseSourcingSearchParams", () => {
  it("opens String's Founding Engineer on the review queue by default", () => {
    expect(parseSourcingSearchParams({})).toEqual({
      focus: { companyId: "string", roleId: "fe" },
      view: "queue",
      previewState: null,
    });
  });

  it("reads a company, a role and a view", () => {
    expect(
      parseSourcingSearchParams({
        company: "northwind",
        role: "ae",
        view: "learnings",
      }),
    ).toEqual({
      focus: { companyId: "northwind", roleId: "ae" },
      view: "learnings",
      previewState: null,
    });
  });

  it("falls back to the company's first role when the role is another company's", () => {
    expect(
      parseSourcingSearchParams({ company: "string", role: "hod" }).focus,
    ).toEqual({ companyId: "string", roleId: "fe" });
    expect(parseSourcingSearchParams({ company: "string" }).focus).toEqual({
      companyId: "string",
      roleId: "fe",
    });
  });

  it("gives Harbor no role, because it has none", () => {
    expect(parseSourcingSearchParams({ company: "harbor" }).focus).toEqual({
      companyId: "harbor",
      roleId: null,
    });
  });

  it("opens a role on its own company when no company is given", () => {
    expect(parseSourcingSearchParams({ role: "hod" }).focus).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("ignores unknown values", () => {
    expect(
      parseSourcingSearchParams({
        company: "nowhere",
        role: "nobody",
        view: "everything",
        state: "broken",
      }),
    ).toEqual({
      focus: { companyId: "string", roleId: "fe" },
      view: "queue",
      previewState: null,
    });
  });

  it("takes the first of a repeated key", () => {
    expect(
      parseSourcingSearchParams({ view: ["cycles", "targets"] }).view,
    ).toBe("cycles");
  });

  it("reads the preview states", () => {
    expect(parseSourcingSearchParams({ state: "loading" }).previewState).toBe(
      "loading",
    );
    expect(
      parseSourcingSearchParams({ state: "unavailable" }).previewState,
    ).toBe("unavailable");
    expect(parseSourcingSearchParams({ state: "empty" }).previewState).toBe(
      null,
    );
  });
});
