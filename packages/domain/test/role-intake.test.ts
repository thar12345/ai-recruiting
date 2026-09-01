import { describe, expect, it } from "vitest";

import {
  isValidOptionalRoleHiringManagerEmail,
  isValidOptionalRoleSchedulingUrl,
  normalizeRoleIntake,
  rolePastedJobDescriptionMaximumCharacters,
} from "../src/index.js";

function intake(overrides: Record<string, unknown> = {}) {
  return {
    hiringManagerEmail: null,
    hiringManagerName: null,
    pastedJobDescription: null,
    schedulingUrl: null,
    title: "Account Executive",
    weeklyApprovalTarget: 3,
    ...overrides,
  };
}

function normalized(overrides: Record<string, unknown> = {}) {
  const result = normalizeRoleIntake(intake(overrides));
  if (!result.ok)
    throw new Error(`Invalid synthetic fixture: ${result.error.code}`);
  return result.value;
}

describe("Role intake normalization", () => {
  it("normalizes compatibility characters and whitespace in the Role title", () => {
    expect(normalized({ title: "  Senior\nＳＤＲ\t—  Platform  " }).title).toBe(
      "Senior SDR — Platform",
    );
  });

  it("distinguishes a required blank title from a malformed title", () => {
    for (const title of ["", " \n\t ", null, undefined]) {
      expect(normalizeRoleIntake(intake({ title }))).toEqual({
        error: {
          code: "role_title_required",
          field: "title",
          kind: "validation",
        },
        ok: false,
      });
    }

    for (const title of [7, `Role\u0000title`, "x".repeat(201)]) {
      expect(normalizeRoleIntake(intake({ title }))).toEqual({
        error: {
          code: "invalid_role_title",
          field: "title",
          kind: "validation",
        },
        ok: false,
      });
    }
  });

  it("maps every blank optional value to null", () => {
    for (const blank of [null, undefined, "", "  \n\t  "]) {
      expect(
        normalized({
          hiringManagerEmail: blank,
          hiringManagerName: blank,
          pastedJobDescription: blank,
          schedulingUrl: blank,
        }),
      ).toMatchObject({
        hiringManagerEmail: null,
        hiringManagerName: null,
        pastedJobDescription: null,
        schedulingUrl: null,
      });
    }
  });

  it("normalizes a hiring-manager name without changing its words", () => {
    expect(
      normalized({ hiringManagerName: "  Sarah\n  Chen  " }).hiringManagerName,
    ).toBe("Sarah Chen");
  });

  it.each([42, "x".repeat(201), "Sarah\u0000Chen"])(
    "rejects the malformed hiring-manager name %s",
    (hiringManagerName) => {
      expect(normalizeRoleIntake(intake({ hiringManagerName }))).toMatchObject({
        error: {
          code: "invalid_role_hiring_manager_name",
          field: "hiring_manager_name",
        },
        ok: false,
      });
    },
  );

  it("normalizes a hiring-manager email for the citext projection", () => {
    expect(
      normalized({ hiringManagerEmail: "  Sarah.Chen@Example.COM\t" })
        .hiringManagerEmail,
    ).toBe("sarah.chen@example.com");
  });

  it("exposes the same optional email rule to interactive clients", () => {
    expect(isValidOptionalRoleHiringManagerEmail("")).toBe(true);
    expect(isValidOptionalRoleHiringManagerEmail("manager@example.com")).toBe(
      true,
    );
    expect(isValidOptionalRoleHiringManagerEmail(".manager@example.com")).toBe(
      false,
    );
  });

  it.each([
    42,
    "sarah",
    "sarah@example",
    "sarah@@example.com",
    "sarah chen@example.com",
    ".sarah@example.com",
    "sarah.@example.com",
    "sarah..chen@example.com",
    "sarah@-example.com",
    "sarah@example-.com",
    "sarah@example.com\u0000",
    `${"a".repeat(309)}@example.com`,
  ])("rejects the malformed hiring-manager email %s", (hiringManagerEmail) => {
    const result = normalizeRoleIntake(intake({ hiringManagerEmail }));

    expect(result).toMatchObject({
      error: {
        code: "invalid_role_hiring_manager_email",
        field: "hiring_manager_email",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(String(hiringManagerEmail));
  });

  it("preserves JD paragraphs while normalizing line endings and compatibility text", () => {
    expect(
      normalized({
        pastedJobDescription:
          " \r\nBuild the ＳＤＲ team.\r\n\r\nOwn pipeline.\r\n ",
      }).pastedJobDescription,
    ).toBe("Build the SDR team.\n\nOwn pipeline.");
  });

  it("accepts the JD character ceiling and rejects content beyond it", () => {
    expect(
      normalized({
        pastedJobDescription: "a".repeat(
          rolePastedJobDescriptionMaximumCharacters,
        ),
      }).pastedJobDescription,
    ).toHaveLength(rolePastedJobDescriptionMaximumCharacters);

    expect(
      normalizeRoleIntake(
        intake({
          pastedJobDescription: "a".repeat(
            rolePastedJobDescriptionMaximumCharacters + 1,
          ),
        }),
      ),
    ).toMatchObject({
      error: { code: "invalid_role_pasted_job_description" },
      ok: false,
    });
  });

  it.each([42, "Role\u0000description"])(
    "rejects malformed pasted JD content without echoing it",
    (pastedJobDescription) => {
      const result = normalizeRoleIntake(intake({ pastedJobDescription }));

      expect(result).toMatchObject({
        error: {
          code: "invalid_role_pasted_job_description",
          field: "pasted_job_description",
        },
        ok: false,
      });
      expect(JSON.stringify(result)).not.toContain(
        String(pastedJobDescription),
      );
    },
  );

  it.each([
    [
      " https://Calendly.com/Sarah-Chen/intro ",
      "https://calendly.com/Sarah-Chen/intro",
    ],
    [
      "https://teams.calendly.com/recruiting/first-call?month=2026-09",
      "https://teams.calendly.com/recruiting/first-call?month=2026-09",
    ],
    ["HTTPS://CAL.COM/sarah/intro", "https://cal.com/sarah/intro"],
    [
      "https://provena.cal.com/team/interview#availability",
      "https://provena.cal.com/team/interview#availability",
    ],
  ])("accepts and canonicalizes %s", (schedulingUrl, expected) => {
    expect(normalized({ schedulingUrl }).schedulingUrl).toBe(expected);
  });

  it("exposes the same optional scheduling rule to interactive clients", () => {
    expect(isValidOptionalRoleSchedulingUrl(null)).toBe(true);
    expect(
      isValidOptionalRoleSchedulingUrl("https://cal.com/manager/interview"),
    ).toBe(true);
    expect(isValidOptionalRoleSchedulingUrl("https://cal.com")).toBe(false);
  });

  it.each([
    "http://cal.com/sarah",
    "https://calendar.example.com/sarah",
    "https://cal.com.evil.example/sarah",
    "https://notcalendly.com/sarah",
    "https://user:secret@cal.com/sarah",
    "https://cal.com:8443/sarah",
    "https://cal.com",
    "https://calendly.com/",
    "https://cal.com/sarah chen",
    "not a url",
    42,
  ])("rejects the non-scheduling URL %s", (schedulingUrl) => {
    const result = normalizeRoleIntake(intake({ schedulingUrl }));

    expect(result).toMatchObject({
      error: {
        code: "invalid_role_scheduling_url",
        field: "scheduling_url",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(String(schedulingUrl));
  });

  it.each([1, 3, 50])("accepts weekly target %i", (weeklyApprovalTarget) => {
    expect(normalized({ weeklyApprovalTarget }).weeklyApprovalTarget).toBe(
      weeklyApprovalTarget,
    );
  });

  it.each([undefined, null, "3", 0, 1.5, 51, Number.NaN])(
    "requires the caller to provide a whole target in range, not %s",
    (weeklyApprovalTarget) => {
      expect(normalizeRoleIntake(intake({ weeklyApprovalTarget }))).toEqual({
        error: {
          code: "invalid_role_weekly_approval_target",
          field: "weekly_approval_target",
          kind: "validation",
        },
        ok: false,
      });
    },
  );

  it("returns deeply stable objects at the public decision boundary", () => {
    const result = normalizeRoleIntake(intake());

    expect(Object.isFrozen(result)).toBe(true);
    expect(result.ok && Object.isFrozen(result.value)).toBe(true);
  });
});
