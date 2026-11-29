// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  applyTurnFocus,
  chatTargetHref,
  defaultChatFocus,
  firstRoleOf,
  focusOnCompany,
  parseChatFocus,
  turnFocusMatches,
} from "./chat-focus";

describe("parseChatFocus", () => {
  it("opens String's Founding Engineer without parameters", () => {
    expect(parseChatFocus({})).toEqual(defaultChatFocus);
  });

  it("reads a company and role", () => {
    expect(parseChatFocus({ company: "northwind", role: "ae" })).toEqual({
      companyId: "northwind",
      roleId: "ae",
    });
  });

  it("opens the company of a lone role", () => {
    expect(parseChatFocus({ role: "hod" })).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("falls back to the company's first role for another company's role", () => {
    expect(parseChatFocus({ company: "string", role: "ae" })).toEqual({
      companyId: "string",
      roleId: "fe",
    });
  });

  it("gives a company with no roles no role", () => {
    expect(parseChatFocus({ company: "harbor" })).toEqual({
      companyId: "harbor",
      roleId: null,
    });
  });

  it("takes the first of a repeated value and ignores unknown ones", () => {
    expect(parseChatFocus({ company: ["lumen", "string"] }).companyId).toBe(
      "lumen",
    );
    expect(parseChatFocus({ company: "nope", role: "nope" })).toEqual(
      defaultChatFocus,
    );
  });
});

describe("company and turn focus", () => {
  it("picks a company's first role", () => {
    expect(firstRoleOf("string")).toBe("fe");
    expect(firstRoleOf("harbor")).toBeNull();
    expect(focusOnCompany("lumen")).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("leaves the focus alone for a turn with none", () => {
    expect(applyTurnFocus(defaultChatFocus, undefined)).toBe(defaultChatFocus);
  });

  it("switches to a company and role", () => {
    expect(
      applyTurnFocus(defaultChatFocus, { company: "northwind", role: "ae" }),
    ).toEqual({ companyId: "northwind", roleId: "ae" });
  });

  it("switches to a company with no roles and leaves a role of the same company", () => {
    expect(applyTurnFocus(defaultChatFocus, { company: "harbor" })).toEqual({
      companyId: "harbor",
      roleId: null,
    });
    expect(
      applyTurnFocus(
        { companyId: "string", roleId: "pe" },
        { company: "string" },
      ),
    ).toEqual({
      companyId: "string",
      roleId: "pe",
    });
  });

  it("takes the company of a lone role", () => {
    expect(applyTurnFocus(defaultChatFocus, { role: "hod" })).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("matches a turn focus only on every field it names", () => {
    expect(turnFocusMatches({ company: "string" }, defaultChatFocus)).toBe(
      true,
    );
    expect(
      turnFocusMatches({ company: "string", role: "pe" }, defaultChatFocus),
    ).toBe(false);
    expect(turnFocusMatches({}, defaultChatFocus)).toBe(false);
    expect(turnFocusMatches(undefined, defaultChatFocus)).toBe(false);
    expect(turnFocusMatches({ company: "string" }, undefined)).toBe(false);
  });
});

describe("chatTargetHref", () => {
  const snapshot = { companyId: "string", roleId: "fe" } as const;

  it("fills the company and role from the snapshot", () => {
    expect(
      chatTargetHref({ screen: "sourcing", view: "queue" }, snapshot),
    ).toBe("/v2/sourcing?company=string&role=fe&view=queue");
  });

  it("keeps a company the target names and drops the snapshot's role", () => {
    expect(
      chatTargetHref(
        { screen: "clients", company: "harbor", view: "draft" },
        snapshot,
      ),
    ).toBe("/v2/clients?company=harbor&view=draft");
  });

  it("carries no role to Clients unless the target names one", () => {
    expect(chatTargetHref({ screen: "clients" }, snapshot)).toBe(
      "/v2/clients?company=string",
    );
    expect(
      chatTargetHref({ screen: "clients", company: "string" }, snapshot),
    ).toBe("/v2/clients?company=string");
    expect(chatTargetHref({ screen: "clients", view: "draft" }, snapshot)).toBe(
      "/v2/clients?company=string&view=draft",
    );
    expect(chatTargetHref({ screen: "clients", role: "pe" }, snapshot)).toBe(
      "/v2/clients?company=string&role=pe",
    );
  });

  it("fills the role when the target names the snapshot's company", () => {
    expect(
      chatTargetHref({ screen: "candidates", company: "string" }, snapshot),
    ).toBe("/v2/candidates?company=string&role=fe");
  });

  it("keeps a role the target names", () => {
    expect(
      chatTargetHref(
        { screen: "outreach", company: "northwind", role: "ae" },
        snapshot,
      ),
    ).toBe("/v2/outreach?company=northwind&role=ae");
  });

  it("leaves out a role the snapshot does not have", () => {
    expect(
      chatTargetHref({ screen: "home" }, { companyId: "harbor", roleId: null }),
    ).toBe("/v2?company=harbor");
  });
});
