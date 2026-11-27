import { describe, expect, it } from "vitest";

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
