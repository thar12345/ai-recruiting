import { describe, expect, it } from "vitest";

import { sampleRoleDetails } from "./clients";
import { sampleMcpRecords } from "./mcp";
import { sampleActiveRoles } from "./roles";
import { sampleRoles } from "./shared";

describe("the /v2 Clients sample data", () => {
  it("has details for every sample role and no other", () => {
    expect(Object.keys(sampleRoleDetails).sort()).toEqual(
      sampleRoles.map(({ id }) => id).sort(),
    );
  });

  it("gives every detail a hiring manager, a place, a pay band and a valid opened date", () => {
    for (const [id, detail] of Object.entries(sampleRoleDetails)) {
      expect(detail.hiringManager.name, id).not.toBe("");
      expect(detail.hiringManager.title, id).not.toBe("");
      expect(detail.location, id).not.toBe("");
      expect(detail.salaryBand, id).not.toBe("");
      expect(detail.openedOn, id).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(Number.isNaN(Date.parse(detail.openedOn)), id).toBe(false);
    }
  });

  it("opens no role after the sample today", () => {
    for (const detail of Object.values(sampleRoleDetails)) {
      expect(detail.openedOn <= "2026-11-27").toBe(true);
    }
  });

  it("agrees with the MCP Role Brain where it states a salary band or a place", () => {
    const itemText = (
      companyId: keyof typeof sampleMcpRecords,
      roleId: keyof typeof sampleRoleDetails,
      key: "salaryBand" | "location",
    ) =>
      sampleMcpRecords[companyId].roleBrains[roleId]?.sections
        .find((section) => section.key === key)
        ?.items.map((item) => item.text);

    expect(itemText("string", "fe", "salaryBand")).toEqual([
      "£90k–£110k base plus EMI options",
    ]);
    expect(sampleRoleDetails.fe.salaryBand).toBe("£90k–£110k + EMI options");
    expect(itemText("string", "pe", "salaryBand")).toEqual([
      "£75k–£95k base plus EMI options",
    ]);
    expect(sampleRoleDetails.pe.salaryBand).toBe("£75k–£95k + EMI options");
    expect(itemText("lumen", "hod", "location")).toEqual([
      "Remote within the EU",
    ]);
    expect(sampleRoleDetails.hod.location).toBe("Remote within the EU");
    expect(sampleRoleDetails.fe.location).toContain("London");
  });

  it("has a Role Brain for every active role, which the detail reads", () => {
    for (const role of sampleActiveRoles) {
      expect(
        sampleMcpRecords[role.companyId].roleBrains[role.roleId],
        role.id,
      ).toBeDefined();
    }
  });
});
