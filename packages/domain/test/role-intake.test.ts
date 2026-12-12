import { describe, expect, it } from "vitest";

import {
  isValidOptionalRoleCompanyPrimaryDomain,
  isValidOptionalRoleHiringManagerEmail,
  isValidOptionalRoleJobDescriptionUrl,
  isValidOptionalRoleSchedulingUrl,
  isValidRoleCompanyName,
  normalizeRoleCompanySelection,
  normalizeRoleHiringManager,
  normalizeRoleIntake,
  roleJobDescriptionUrlMaximumCharacters,
  rolePastedJobDescriptionMaximumCharacters,
  roleWeeklyApprovalTargetDefault,
  roleWeeklyApprovalTargetMaximum,
  roleWeeklyApprovalTargetMinimum,
} from "../src/index.js";

describe("Role Company selection normalization", () => {
  it("canonicalizes an existing Company UUID and rejects ambiguous shapes", () => {
    expect(
      normalizeRoleCompanySelection({
        companyId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
        kind: "existing",
      }),
    ).toEqual({
      ok: true,
      value: {
        companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        kind: "existing",
      },
    });

    for (const selection of [
      { companyId: "not-a-uuid", kind: "existing" },
      { companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", kind: "new" },
      {
        companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        kind: "existing",
        name: "Acme",
      },
      { kind: "unknown" },
      null,
    ]) {
      expect(normalizeRoleCompanySelection(selection)).toEqual({
        error: {
          code: "invalid_role_company_selection",
          field: "company",
          kind: "validation",
        },
        ok: false,
      });
    }
  });

  it("normalizes a new Company name and optional hostname", () => {
    expect(
      normalizeRoleCompanySelection({
        kind: "new",
        name: "  Ａcme\n  Labs  ",
        primaryDomain: " ACME.Example ",
        trainingUse: "allowed",
      }),
    ).toEqual({
      ok: true,
      value: {
        kind: "new",
        name: "Acme Labs",
        primaryDomain: "acme.example",
        trainingUse: "allowed",
      },
    });
    expect(
      normalizeRoleCompanySelection({
        kind: "new",
        name: "Acme",
        primaryDomain: " ",
        trainingUse: "denied",
      }),
    ).toMatchObject({
      ok: true,
      value: { primaryDomain: null, trainingUse: "denied" },
    });
    expect(isValidRoleCompanyName("Acme")).toBe(true);
    expect(isValidOptionalRoleCompanyPrimaryDomain("")).toBe(true);
    expect(isValidOptionalRoleCompanyPrimaryDomain("acme.example")).toBe(true);
  });

  it.each([undefined, null, "", "unknown", "ALLOWED", true])(
    "requires an explicit allowed or denied training choice for a new Company, not %s",
    (trainingUse) => {
      expect(
        normalizeRoleCompanySelection({
          kind: "new",
          name: "Acme",
          primaryDomain: null,
          trainingUse,
        }),
      ).toEqual({
        error: {
          code: "invalid_role_company_training_use",
          field: "company_training_use",
          kind: "validation",
        },
        ok: false,
      });
    },
  );

  it("rejects a new Company selection without the training choice key", () => {
    expect(
      normalizeRoleCompanySelection({
        kind: "new",
        name: "Acme",
        primaryDomain: null,
      }),
    ).toMatchObject({
      error: { code: "invalid_role_company_selection" },
      ok: false,
    });
  });

  it("distinguishes a missing Company name from malformed input", () => {
    expect(
      normalizeRoleCompanySelection({
        kind: "new",
        name: " \n ",
        primaryDomain: null,
        trainingUse: "denied",
      }),
    ).toEqual({
      error: {
        code: "role_company_name_required",
        field: "company_name",
        kind: "validation",
      },
      ok: false,
    });
    expect(
      normalizeRoleCompanySelection({
        kind: "new",
        name: "x".repeat(201),
        primaryDomain: null,
        trainingUse: "denied",
      }),
    ).toMatchObject({
      error: { code: "invalid_role_company_name", field: "company_name" },
      ok: false,
    });
  });

  it.each([
    "https://acme.example",
    "acme.example/path",
    "acme.example:443",
    "user@acme.example",
    "127.0.0.1",
    "[::1]",
    "localhost",
    "-acme.example",
    "acme-.example",
    `acme.${"x".repeat(64)}`,
    `${"a".repeat(250)}.com`,
  ])("rejects the non-hostname Company domain %s", (primaryDomain) => {
    const result = normalizeRoleCompanySelection({
      kind: "new",
      name: "Acme",
      primaryDomain,
      trainingUse: "denied",
    });
    expect(result).toMatchObject({
      error: {
        code: "invalid_role_company_primary_domain",
        field: "company_primary_domain",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(primaryDomain);
  });
});

function intake(overrides: Record<string, unknown> = {}) {
  return {
    hiringManagerEmail: null,
    hiringManagerName: null,
    jobDescriptionMode: "pasted_text",
    jobDescriptionValue: null,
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
          jobDescriptionValue: blank,
          schedulingUrl: blank,
        }),
      ).toMatchObject({
        hiringManagerEmail: null,
        hiringManagerName: null,
        jobDescription: { kind: "none" },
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

  it("applies the intake hiring-manager rules to a later edit of the pair", () => {
    expect(
      normalizeRoleHiringManager({
        hiringManagerEmail: "  Sarah.Chen@Example.COM\t",
        hiringManagerName: "  Sarah\n  Chen  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        hiringManagerEmail: "sarah.chen@example.com",
        hiringManagerName: "Sarah Chen",
      },
    });
    expect(
      normalizeRoleHiringManager({
        hiringManagerEmail: " ",
        hiringManagerName: "",
      }),
    ).toEqual({
      ok: true,
      value: { hiringManagerEmail: null, hiringManagerName: null },
    });
    expect(
      normalizeRoleHiringManager({
        hiringManagerEmail: "sarah@@example.com",
        hiringManagerName: "x".repeat(201),
      }),
    ).toMatchObject({
      error: { field: "hiring_manager_name" },
      ok: false,
    });
    const invalidEmail = normalizeRoleHiringManager({
      hiringManagerEmail: "sarah@@example.com",
      hiringManagerName: "Sarah Chen",
    });
    expect(invalidEmail).toMatchObject({
      error: {
        code: "invalid_role_hiring_manager_email",
        field: "hiring_manager_email",
      },
      ok: false,
    });
    expect(JSON.stringify(invalidEmail)).not.toContain("sarah");
  });

  it("preserves JD paragraphs while normalizing line endings and compatibility text", () => {
    expect(
      normalized({
        jobDescriptionValue:
          " \r\nBuild the ＳＤＲ team.\r\n\r\nOwn pipeline.\r\n ",
      }).jobDescription,
    ).toEqual({
      kind: "pasted_text",
      text: "Build the SDR team.\n\nOwn pipeline.",
    });
  });

  it("accepts the JD character ceiling and rejects content beyond it", () => {
    expect(
      normalized({
        jobDescriptionValue: "a".repeat(
          rolePastedJobDescriptionMaximumCharacters,
        ),
      }).jobDescription,
    ).toEqual({
      kind: "pasted_text",
      text: "a".repeat(rolePastedJobDescriptionMaximumCharacters),
    });

    expect(
      normalizeRoleIntake(
        intake({
          jobDescriptionValue: "a".repeat(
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
    (jobDescriptionValue) => {
      const result = normalizeRoleIntake(intake({ jobDescriptionValue }));

      expect(result).toMatchObject({
        error: {
          code: "invalid_role_pasted_job_description",
          field: "job_description",
        },
        ok: false,
      });
      expect(JSON.stringify(result)).not.toContain(String(jobDescriptionValue));
    },
  );

  it("canonicalizes a public HTTPS JD URL without fetching it", () => {
    expect(
      normalized({
        jobDescriptionMode: "url",
        jobDescriptionValue:
          "HTTPS://JOBS.EXAMPLE.COM:443/openings/sales%20lead?team=go-to-market#role",
      }).jobDescription,
    ).toEqual({
      kind: "url",
      sourceUrl:
        "https://jobs.example.com/openings/sales%20lead?team=go-to-market#role",
    });
  });

  it("exposes the same optional JD URL rule to interactive clients", () => {
    expect(isValidOptionalRoleJobDescriptionUrl(" ")).toBe(true);
    expect(
      isValidOptionalRoleJobDescriptionUrl("https://jobs.example.com/role"),
    ).toBe(true);
    expect(isValidOptionalRoleJobDescriptionUrl("https://127.0.0.1/role")).toBe(
      false,
    );
  });

  it.each([
    "http://jobs.example.com/role",
    "https://person:secret@jobs.example.com/role",
    "https://jobs.example.com:8443/role",
    "https://127.0.0.1/role",
    "https://2130706433/role",
    "https://[::1]/role",
    "https://jobs.example.com/a b",
    "https://jobs.example.com/a\\b",
    "https://jobs.example.com/a\uFF3Cb",
    "https://jobs.example.com/a\u3000b",
    "https://jobs.example.com/role\u0000",
    "not-a-url",
    "x".repeat(roleJobDescriptionUrlMaximumCharacters + 1),
  ])(
    "rejects the unsafe or malformed JD URL %s without echoing it",
    (value) => {
      const result = normalizeRoleIntake(
        intake({ jobDescriptionMode: "url", jobDescriptionValue: value }),
      );

      expect(result).toMatchObject({
        error: {
          code: "invalid_role_job_description_url",
          field: "job_description",
        },
        ok: false,
      });
      expect(JSON.stringify(result)).not.toContain(value);
    },
  );

  it.each([null, "paste", 1])(
    "rejects the unknown JD mode %s even when the value is blank",
    (jobDescriptionMode) => {
      expect(
        normalizeRoleIntake(
          intake({ jobDescriptionMode, jobDescriptionValue: null }),
        ),
      ).toEqual({
        error: {
          code: "invalid_role_job_description_mode",
          field: "job_description_mode",
          kind: "validation",
        },
        ok: false,
      });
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
    [
      "https://calendar.google.com/calendar/u/0/appointments/schedules/AcZssZ2Ex_ample-1",
      "https://calendar.google.com/calendar/appointments/schedules/AcZssZ2Ex_ample-1",
    ],
    [
      "https://Calendar.Google.com/calendar/appointments/schedules/AcZssZ2Example/?gv=true",
      "https://calendar.google.com/calendar/appointments/schedules/AcZssZ2Example/?gv=true",
    ],
    [
      "https://calendar.app.google/Ab12Cd34Ef",
      "https://calendar.app.google/Ab12Cd34Ef",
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
    "https://calendar.google.com/calendar/u/0/r/week",
    "https://calendar.google.com/calendar/appointments/schedules/",
    "https://calendar.google.com/appointments/schedules/AcZssZ2Example",
    "https://calendar.google.com/calendar/appointments/schedules/AcZss/extra",
    "https://team.calendar.google.com/calendar/appointments/schedules/AcZss",
    "https://calendar.app.google/",
    "https://calendar.app.google.evil.example/Ab12Cd34Ef",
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

  it("starts a Role on a default target the normalizer accepts", () => {
    expect(roleWeeklyApprovalTargetDefault).toBe(3);
    expect(roleWeeklyApprovalTargetDefault).toBeGreaterThanOrEqual(
      roleWeeklyApprovalTargetMinimum,
    );
    expect(roleWeeklyApprovalTargetDefault).toBeLessThanOrEqual(
      roleWeeklyApprovalTargetMaximum,
    );
    expect(
      normalized({ weeklyApprovalTarget: roleWeeklyApprovalTargetDefault })
        .weeklyApprovalTarget,
    ).toBe(roleWeeklyApprovalTargetDefault);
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
