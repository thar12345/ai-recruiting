import { describe, expect, it } from "vitest";

import { sampleDraftRoles, type DraftRole } from "../sample-data/roles";
import {
  clientsHref,
  clientsHrefFromCompanies,
  clientsHrefFromRoles,
  clientsQueryOf,
  clientsRoleKey,
  parseClientsFocus,
} from "./clients-focus";

function parse(search: string, createdDrafts: readonly DraftRole[] = []) {
  return parseClientsFocus(new URLSearchParams(search), createdDrafts);
}

const created: DraftRole = {
  id: "created-1",
  title: "Growth Lead",
  companyId: "northwind",
  companyName: "Northwind",
  setup: "awaitingJobDescription",
  missing: ["jobDescription"],
  cpl: null,
};

describe("parseClientsFocus", () => {
  it("shows every company and role, on the Active tab, for a bare address", () => {
    expect(parse("")).toEqual({
      companyId: null,
      roleKey: null,
      view: "active",
      previewState: "ready",
    });
  });

  it("reads a company, a role of that company and a tab", () => {
    expect(parse("company=string&role=fe&view=archived")).toEqual({
      companyId: "string",
      roleKey: "fe",
      view: "archived",
      previewState: "ready",
    });
  });

  it("falls back to All companies for an unknown company", () => {
    expect(parse("company=nope")).toMatchObject({ companyId: null });
  });

  it("lets a role alone bring its own company", () => {
    expect(parse("role=hod")).toMatchObject({
      companyId: "lumen",
      roleKey: "hod",
    });
    expect(parse("company=nope&role=ae")).toMatchObject({
      companyId: "northwind",
      roleKey: "ae",
    });
  });

  it("drops a role that belongs to another company and keeps the company", () => {
    expect(parse("company=lumen&role=fe")).toMatchObject({
      companyId: "lumen",
      roleKey: null,
    });
  });

  it("names a paused role by its sample role id", () => {
    expect(parse("role=pe")).toMatchObject({
      companyId: "string",
      roleKey: "pe",
    });
  });

  it("names drafts and archived roles by their own ids", () => {
    expect(parse("role=draft-growth-marketer")).toMatchObject({
      companyId: "northwind",
      roleKey: "draft-growth-marketer",
    });
    expect(parse("role=archived-staff-engineer")).toMatchObject({
      companyId: "lumen",
      roleKey: "archived-staff-engineer",
    });
    expect(parse("company=string&role=archived-brand-designer")).toMatchObject({
      companyId: "string",
      roleKey: "archived-brand-designer",
    });
  });

  it("knows the drafts created in this session and not others", () => {
    expect(parse("role=created-1", [created])).toMatchObject({
      companyId: "northwind",
      roleKey: "created-1",
    });
    expect(parse("role=created-1")).toMatchObject({
      companyId: null,
      roleKey: null,
    });
  });

  it("keeps a draft of a company that is not a sample company out of every company", () => {
    const elsewhere = { ...created, companyId: null, companyName: "Acme" };

    expect(
      parse("company=northwind&role=created-1", [elsewhere]),
    ).toMatchObject({ companyId: "northwind", roleKey: null });
  });

  it("treats an unknown tab as Active", () => {
    expect(parse("view=nonsense").view).toBe("active");
    expect(parse("view=draft").view).toBe("draft");
  });

  it("reads the two preview states, which show no focus", () => {
    expect(parse("state=empty&company=string&role=fe&view=draft")).toEqual({
      companyId: null,
      roleKey: null,
      view: "draft",
      previewState: "empty",
    });
    expect(parse("state=unavailable")).toMatchObject({
      previewState: "unavailable",
    });
    expect(parse("state=other").previewState).toBe("ready");
  });

  it("reads the first of a repeated parameter", () => {
    expect(
      parseClientsFocus(
        clientsQueryOf({ company: ["lumen", "string"], view: ["draft"] }),
      ),
    ).toMatchObject({ companyId: "lumen", view: "draft" });
  });
});

describe("clientsRoleKey", () => {
  it("is the sample role id for an active role and the id for the rest", () => {
    expect(
      clientsRoleKey({
        id: "active-fe",
        title: "Founding Engineer",
        companyId: "string",
        roleId: "fe",
        stage: { kind: "paused" },
        readyPool: { count: 0, target: 1 },
        outreach: { kind: "templateAwaitingApproval" },
        withClient: { pending: 0, businessDays: null, overdue: false },
        cpl: null,
      }),
    ).toBe("fe");
    expect(clientsRoleKey(sampleDraftRoles[0] as DraftRole)).toBe(
      "draft-growth-marketer",
    );
  });
});

describe("clientsHref", () => {
  const all = {
    companyId: null,
    roleKey: null,
    view: "active",
    previewState: "ready",
  } as const;

  it("is the bare address for All companies on the Active tab", () => {
    expect(clientsHref(all)).toBe("/v2/clients");
  });

  it("writes company, role and tab in that order and leaves out Active", () => {
    expect(clientsHref({ ...all, companyId: "string" })).toBe(
      "/v2/clients?company=string",
    );
    expect(clientsHref({ ...all, companyId: "string", roleKey: "fe" })).toBe(
      "/v2/clients?company=string&role=fe",
    );
    expect(clientsHref({ ...all, companyId: "northwind", view: "draft" })).toBe(
      "/v2/clients?company=northwind&view=draft",
    );
    expect(clientsHref({ ...all, view: "archived" })).toBe(
      "/v2/clients?view=archived",
    );
  });

  it("keeps a preview state and writes no focus with it", () => {
    expect(clientsHref({ ...all, previewState: "empty" })).toBe(
      "/v2/clients?state=empty",
    );
    expect(
      clientsHref({
        companyId: "string",
        roleKey: "fe",
        view: "draft",
        previewState: "empty",
      }),
    ).toBe("/v2/clients?view=draft&state=empty");
  });

  it("round-trips through the parser", () => {
    for (const search of [
      "",
      "company=lumen",
      "company=string&role=pe",
      "company=northwind&view=draft",
      "company=lumen&role=archived-staff-engineer",
      "view=archived",
    ]) {
      const address = parse(search);
      const href = clientsHref(address);

      expect(
        parseClientsFocus(new URL(href, "https://x.test").searchParams),
      ).toEqual(address);
    }
  });
});

describe("the redirects from the old screens", () => {
  const roles = (search: string) =>
    clientsHrefFromRoles(new URLSearchParams(search));
  const companies = (search: string) =>
    clientsHrefFromCompanies(new URLSearchParams(search));

  it("sends a bare old address to the bare Clients address", () => {
    expect(roles("")).toBe("/v2/clients");
    expect(companies("")).toBe("/v2/clients");
  });

  it("carries the Roles tab, company, role and state over", () => {
    expect(roles("view=draft")).toBe("/v2/clients?view=draft");
    expect(roles("view=archived")).toBe("/v2/clients?view=archived");
    expect(roles("company=harbor&view=draft")).toBe(
      "/v2/clients?company=harbor&view=draft",
    );
    expect(roles("company=string&role=fe")).toBe(
      "/v2/clients?company=string&role=fe",
    );
    expect(roles("state=empty&view=draft")).toBe(
      "/v2/clients?view=draft&state=empty",
    );
    expect(roles("state=unavailable")).toBe("/v2/clients?state=unavailable");
  });

  it("drops what Clients does not know", () => {
    expect(roles("view=nonsense&company=nope&role=nope")).toBe("/v2/clients");
    expect(roles("state=default")).toBe("/v2/clients");
  });

  it("carries only the Companies company and state over", () => {
    expect(companies("company=string")).toBe("/v2/clients?company=string");
    expect(companies("company=string&role=fe&view=draft")).toBe(
      "/v2/clients?company=string",
    );
    expect(companies("role=fe")).toBe("/v2/clients");
    expect(companies("state=empty")).toBe("/v2/clients?state=empty");
    expect(companies("state=unavailable")).toBe(
      "/v2/clients?state=unavailable",
    );
    expect(companies("state=default")).toBe("/v2/clients");
    expect(companies("company=nope")).toBe("/v2/clients");
  });

  it("reads the address Next hands a page", () => {
    expect(
      clientsHrefFromRoles(
        clientsQueryOf({
          company: "harbor",
          view: ["draft"],
          state: undefined,
        }),
      ),
    ).toBe("/v2/clients?company=harbor&view=draft");
  });
});
