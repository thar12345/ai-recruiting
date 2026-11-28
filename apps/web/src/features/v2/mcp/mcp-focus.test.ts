import { describe, expect, it } from "vitest";

import { mcpAddress, parseMcpFocus, parseMcpState } from "./mcp-focus";

describe("parseMcpFocus", () => {
  it("opens on String, Company only, with no address", () => {
    expect(parseMcpFocus(undefined, undefined)).toEqual({
      companyId: "string",
      roleId: null,
    });
  });

  it("reads a company and a role of that company", () => {
    expect(parseMcpFocus("string", "fe")).toEqual({
      companyId: "string",
      roleId: "fe",
    });
    expect(parseMcpFocus("lumen", "hod")).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
    expect(parseMcpFocus("harbor", undefined)).toEqual({
      companyId: "harbor",
      roleId: null,
    });
  });

  it("opens a role alone on the company that owns it", () => {
    expect(parseMcpFocus(undefined, "ae")).toEqual({
      companyId: "northwind",
      roleId: "ae",
    });
    expect(parseMcpFocus("nonsense", "pe")).toEqual({
      companyId: "string",
      roleId: "pe",
    });
  });

  it("drops a role that belongs to another company", () => {
    expect(parseMcpFocus("northwind", "fe")).toEqual({
      companyId: "northwind",
      roleId: null,
    });
    expect(parseMcpFocus("harbor", "ae")).toEqual({
      companyId: "harbor",
      roleId: null,
    });
  });

  it("reads unknown ids as String, Company only, and takes the first of a repeated value", () => {
    expect(parseMcpFocus("nonsense", "nonsense")).toEqual({
      companyId: "string",
      roleId: null,
    });
    expect(parseMcpFocus(["lumen", "string"], ["hod"])).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });
});

describe("parseMcpState", () => {
  it("reads pull-fails and treats anything else as the sample connectors", () => {
    expect(parseMcpState("pull-fails")).toBe("pull-fails");
    expect(parseMcpState(["pull-fails"])).toBe("pull-fails");
    expect(parseMcpState("nonsense")).toBe("default");
    expect(parseMcpState(undefined)).toBe("default");
  });
});

describe("mcpAddress", () => {
  it("names the company, and the role when there is one", () => {
    expect(mcpAddress({ companyId: "string", roleId: null }, "default")).toBe(
      "/v2/mcp?company=string",
    );
    expect(mcpAddress({ companyId: "string", roleId: "fe" }, "default")).toBe(
      "/v2/mcp?company=string&role=fe",
    );
  });

  it("keeps the preview state the page was opened with", () => {
    expect(
      mcpAddress({ companyId: "lumen", roleId: "hod" }, "pull-fails"),
    ).toBe("/v2/mcp?company=lumen&role=hod&state=pull-fails");
  });
});
