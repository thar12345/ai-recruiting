import { describe, expect, it } from "vitest";

import { sampleToday } from "./candidates";
import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleDraftRoles,
  sampleNewRoleFailureEmails,
} from "./roles";
import { sampleCompanies, sampleRoles } from "./shared";

describe("the /v2 Roles sample data", () => {
  it("ties every active role to a shared role of the same company and title", () => {
    for (const role of sampleActiveRoles) {
      const shared = sampleRoles.find(({ id }) => id === role.roleId);

      expect(shared?.companyId, role.id).toBe(role.companyId);
      expect(shared?.title, role.id).toBe(role.title);
    }
  });

  it("lists the active roles in the order of the shared roles", () => {
    expect(sampleActiveRoles.map(({ roleId }) => roleId)).toEqual(
      sampleRoles.map(({ id }) => id),
    );
  });

  it("dates every archived role on a real day on or before the sample today", () => {
    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    for (const role of sampleArchivedRoles) {
      const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(role.closedAt);
      expect(parts, role.id).not.toBeNull();
      const year = Number(parts?.[1]);
      const month = Number(parts?.[2]);
      const date = Number(parts?.[3]);
      const parsed = new Date(Date.UTC(year, month - 1, date));

      expect(parsed.getUTCDate(), role.id).toBe(date);
      expect(role.closedAt <= sampleToday, role.id).toBe(true);
      expect(role.closedOn, role.id).toBe(
        `${date} ${monthNames[month - 1]} ${year}`,
      );
    }
  });

  it("names a sample company on every draft and archived role that has one", () => {
    const companyIds: readonly string[] = sampleCompanies.map(({ id }) => id);

    for (const role of sampleArchivedRoles) {
      expect(companyIds, role.id).toContain(role.companyId);
    }
    for (const role of sampleDraftRoles) {
      if (role.companyId !== null) {
        expect(companyIds, role.id).toContain(role.companyId);
      }
    }
  });

  it("keeps the failure triggers on reserved example addresses", () => {
    for (const email of Object.keys(sampleNewRoleFailureEmails)) {
      expect(email).toMatch(/@example\.com$/u);
    }
  });

  it("never lets the ready pool exceed its target", () => {
    for (const role of sampleActiveRoles) {
      expect(role.readyPool.count, role.id).toBeLessThanOrEqual(
        role.readyPool.target,
      );
    }
  });
});
