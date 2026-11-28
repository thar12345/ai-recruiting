import {
  sampleNewRoleFailureEmails,
  sampleCompanyName,
  type DraftMissingItem,
  type DraftRole,
  type NewRoleFailure,
} from "../sample-data/roles";
import { sampleCompanies, type SampleCompanyId } from "../sample-data/shared";

export const newRoleCompanyChoice = "new";

export type NewRoleFormValues = {
  companyId: SampleCompanyId | typeof newRoleCompanyChoice | null;
  newCompanyName: string;
  newCompanyDomain: string;
  trainingUse: boolean;
  roleTitle: string;
  managerName: string;
  managerEmail: string;
  jdMode: "paste" | "url";
  jdText: string;
  jdUrl: string;
  schedulingLink: string;
  weeklyTarget: string;
  csvFileName: string | null;
};

export const emptyNewRoleForm: NewRoleFormValues = {
  companyId: null,
  newCompanyName: "",
  newCompanyDomain: "",
  trainingUse: false,
  roleTitle: "",
  managerName: "",
  managerEmail: "",
  jdMode: "paste",
  jdText: "",
  jdUrl: "",
  schedulingLink: "",
  weeklyTarget: "3",
  csvFileName: null,
};

/** In the order they appear in the form, which is the order focus moves in. */
export const newRoleFieldOrder = [
  "company",
  "newName",
  "newDomain",
  "roleTitle",
  "managerEmail",
  "target",
] as const;

export type NewRoleField = (typeof newRoleFieldOrder)[number];

export type NewRoleFieldError = "required" | "invalid" | "alreadyExists";

export type NewRoleFormErrors = Partial<
  Record<NewRoleField, NewRoleFieldError>
>;

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const hostnamePattern =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/iu;
const weeklyTargetRange = { min: 1, max: 50 } as const;

export function isNewRoleFormDirty(values: NewRoleFormValues): boolean {
  return (Object.keys(emptyNewRoleForm) as (keyof NewRoleFormValues)[]).some(
    (key) => values[key] !== emptyNewRoleForm[key],
  );
}

export function validateNewRoleForm(
  values: NewRoleFormValues,
): NewRoleFormErrors {
  const errors: NewRoleFormErrors = {};

  if (values.companyId === null) errors.company = "required";
  if (values.companyId === newRoleCompanyChoice) {
    if (values.newCompanyName.trim() === "") errors.newName = "required";
    const domain = values.newCompanyDomain.trim();
    if (domain !== "" && !hostnamePattern.test(domain)) {
      errors.newDomain = "invalid";
    }
  }
  if (values.roleTitle.trim() === "") errors.roleTitle = "required";
  const email = values.managerEmail.trim();
  if (email !== "" && !emailPattern.test(email))
    errors.managerEmail = "invalid";

  const target = Number(values.weeklyTarget);
  if (
    values.weeklyTarget.trim() === "" ||
    !Number.isInteger(target) ||
    target < weeklyTargetRange.min ||
    target > weeklyTargetRange.max
  ) {
    errors.target = "invalid";
  }

  return errors;
}

export function firstInvalidField(
  errors: NewRoleFormErrors,
): NewRoleField | null {
  return newRoleFieldOrder.find((field) => errors[field] !== undefined) ?? null;
}

export type NewRoleResolution =
  | { kind: "success" }
  | {
      kind: "failure";
      feedback: NewRoleFailure | "companyAlreadyExists";
      /** The new company name that collided, so its field error can follow it. */
      collidedName?: string;
    };

function normalise(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Decides, without a server, what the real request would answer. A new company
 * that reuses a sample company's name, or a hiring-manager email listed in
 * `sampleNewRoleFailureEmails`, fails; anything else succeeds.
 */
export function resolveNewRoleSubmission(
  values: NewRoleFormValues,
): NewRoleResolution {
  if (values.companyId === newRoleCompanyChoice) {
    const name = normalise(values.newCompanyName);
    if (sampleCompanies.some((company) => normalise(company.name) === name)) {
      return {
        kind: "failure",
        feedback: "companyAlreadyExists",
        collidedName: name,
      };
    }
  }

  const email = normalise(values.managerEmail);
  for (const [failureEmail, feedback] of Object.entries(
    sampleNewRoleFailureEmails,
  )) {
    if (email === failureEmail) return { kind: "failure", feedback };
  }

  return { kind: "success" };
}

/** The Draft row a successful submission adds to the Draft tab. */
export function deriveCreatedDraft(
  values: NewRoleFormValues,
  id: string,
): DraftRole {
  const jobDescription =
    values.jdMode === "paste" ? values.jdText : values.jdUrl;
  const missing: DraftMissingItem[] = ["salaryBand"];
  if (values.managerName.trim() === "" && values.managerEmail.trim() === "") {
    missing.push("hiringManager");
  }
  if (jobDescription.trim() === "") missing.push("jobDescription");
  if (values.schedulingLink.trim() === "") missing.push("schedulingLink");

  const existingCompanyId =
    values.companyId === null || values.companyId === newRoleCompanyChoice
      ? null
      : values.companyId;

  return {
    id,
    title: values.roleTitle.trim(),
    companyId: existingCompanyId,
    companyName:
      existingCompanyId === null
        ? values.newCompanyName.trim()
        : sampleCompanyName(existingCompanyId),
    setup:
      jobDescription.trim() === ""
        ? "awaitingJobDescription"
        : "roleBrainBuilding",
    missing,
    cpl: "account",
  };
}
