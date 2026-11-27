import { describe, expect, it } from "vitest";

import {
  deriveCreatedDraft,
  emptyNewRoleForm,
  firstInvalidField,
  isNewRoleFormDirty,
  newRoleCompanyChoice,
  resolveNewRoleSubmission,
  validateNewRoleForm,
  type NewRoleFormValues,
} from "./new-role-form";

function form(patch: Partial<NewRoleFormValues> = {}): NewRoleFormValues {
  return {
    ...emptyNewRoleForm,
    companyId: "northwind",
    roleTitle: "Growth Lead",
    ...patch,
  };
}

describe("validateNewRoleForm", () => {
  it("asks for a company and a role title", () => {
    expect(validateNewRoleForm(emptyNewRoleForm)).toEqual({
      company: "required",
      roleTitle: "required",
    });
  });

  it("accepts an existing company and a title", () => {
    expect(validateNewRoleForm(form())).toEqual({});
  });

  it("asks for a name when the company is new, and checks the domain", () => {
    expect(
      validateNewRoleForm(
        form({
          companyId: newRoleCompanyChoice,
          newCompanyName: "  ",
          newCompanyDomain: "https://acme.example/careers",
        }),
      ),
    ).toEqual({ newName: "required", newDomain: "invalid" });
    expect(
      validateNewRoleForm(
        form({
          companyId: newRoleCompanyChoice,
          newCompanyName: "Acme",
          newCompanyDomain: "acme.example",
        }),
      ),
    ).toEqual({});
  });

  it("checks the hiring manager email only when one is given", () => {
    expect(validateNewRoleForm(form({ managerEmail: "nobody" }))).toEqual({
      managerEmail: "invalid",
    });
    expect(
      validateNewRoleForm(form({ managerEmail: "chris@example.com" })),
    ).toEqual({});
  });

  it.each(["", "0", "51", "2.5", "many"])(
    "rejects a weekly target of %j",
    (weeklyTarget) => {
      expect(validateNewRoleForm(form({ weeklyTarget }))).toEqual({
        target: "invalid",
      });
    },
  );

  it.each(["1", "3", "50"])("accepts a weekly target of %s", (weeklyTarget) => {
    expect(validateNewRoleForm(form({ weeklyTarget }))).toEqual({});
  });

  it("finds the first invalid field in form order", () => {
    expect(
      firstInvalidField({ target: "invalid", roleTitle: "required" }),
    ).toBe("roleTitle");
    expect(firstInvalidField({})).toBeNull();
  });
});

describe("isNewRoleFormDirty", () => {
  it("is clean for the blank form and dirty once anything changes", () => {
    expect(isNewRoleFormDirty(emptyNewRoleForm)).toBe(false);
    expect(isNewRoleFormDirty({ ...emptyNewRoleForm, roleTitle: "x" })).toBe(
      true,
    );
    expect(isNewRoleFormDirty({ ...emptyNewRoleForm, weeklyTarget: "4" })).toBe(
      true,
    );
  });
});

describe("resolveNewRoleSubmission", () => {
  it("succeeds for an ordinary request", () => {
    expect(resolveNewRoleSubmission(form())).toEqual({ kind: "success" });
  });

  it.each([
    ["inactive@example.com", "companyInactive"],
    ["conflict@example.com", "idempotencyConflict"],
    [" Unavailable@Example.com ", "unavailable"],
  ] as const)("fails for %s", (managerEmail, feedback) => {
    expect(resolveNewRoleSubmission(form({ managerEmail }))).toEqual({
      kind: "failure",
      feedback,
    });
  });

  it("rejects a new company that reuses a sample company's name", () => {
    expect(
      resolveNewRoleSubmission(
        form({ companyId: newRoleCompanyChoice, newCompanyName: " lumen " }),
      ),
    ).toEqual({
      kind: "failure",
      feedback: "companyAlreadyExists",
      collidedName: "lumen",
    });
  });
});

describe("deriveCreatedDraft", () => {
  it("lists what the form left empty and waits for a job description", () => {
    expect(
      deriveCreatedDraft(form({ roleTitle: " Growth Lead " }), "d1"),
    ).toEqual({
      id: "d1",
      title: "Growth Lead",
      companyId: "northwind",
      companyName: "Northwind",
      setup: "awaitingJobDescription",
      missing: [
        "salaryBand",
        "hiringManager",
        "jobDescription",
        "schedulingLink",
      ],
      cpl: "account",
    });
  });

  it("drops what was filled in and starts the Role Brain once there is a job description", () => {
    const draft = deriveCreatedDraft(
      form({
        companyId: newRoleCompanyChoice,
        newCompanyName: "Acme",
        managerName: "Chris",
        jdMode: "url",
        jdUrl: "https://docs.example/jd",
        schedulingLink: "https://cal.example/chris",
      }),
      "d2",
    );

    expect(draft.companyId).toBeNull();
    expect(draft.companyName).toBe("Acme");
    expect(draft.setup).toBe("roleBrainBuilding");
    expect(draft.missing).toEqual(["salaryBand"]);
  });
});
