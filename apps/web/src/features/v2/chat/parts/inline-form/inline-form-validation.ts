import {
  isValidSampleCompanyDomain,
  normalizeSampleCompanyName,
} from "@/features/v2/companies/new-company-form";
import {
  emptyNewRoleForm,
  newRoleCompanyChoice,
  validateNewRoleForm,
  type NewRoleFormValues,
} from "@/features/v2/roles/new-role-form";
import { sampleCompanies } from "@/features/v2/sample-data/shared";

import type { InlineFormData } from "./schema";

export type InlineFormValues = Readonly<Record<string, string>>;
export type InlineFormFieldError = "required" | "invalid";
export type InlineFormErrors = Readonly<
  Record<string, InlineFormFieldError | undefined>
>;

/** The sample company a typed name stands for, ignoring case and spacing. */
export function findSampleCompany(name: string) {
  const wanted = name.trim().toLowerCase();

  return sampleCompanies.find(
    (company) => company.name.toLowerCase() === wanted,
  );
}

function isBlank(value: string | undefined): boolean {
  return (value ?? "").trim() === "";
}

function draftRoleErrors(values: InlineFormValues): InlineFormErrors {
  const typedCompany = (values.company ?? "").trim();
  const known = findSampleCompany(typedCompany);
  const companyId: NewRoleFormValues["companyId"] =
    known !== undefined
      ? known.id
      : typedCompany === ""
        ? null
        : newRoleCompanyChoice;
  const roleErrors = validateNewRoleForm({
    ...emptyNewRoleForm,
    roleTitle: values.roleTitle ?? "",
    managerName: values.hiringManager ?? "",
    companyId,
    newCompanyName: known === undefined ? typedCompany : "",
  });

  return {
    roleTitle: roleErrors.roleTitle === undefined ? undefined : "required",
    company:
      roleErrors.company !== undefined || roleErrors.newName !== undefined
        ? "required"
        : undefined,
  };
}

function companyErrors(values: InlineFormValues): InlineFormErrors {
  const name = values.name ?? "";
  const nameError =
    normalizeSampleCompanyName(name) !== null
      ? undefined
      : isBlank(name)
        ? "required"
        : "invalid";

  return {
    name: nameError,
    domain: isValidSampleCompanyDomain(values.domain ?? "")
      ? undefined
      : "invalid",
  };
}

/**
 * The error for each field that fails, using the rules of the screen form the
 * payload stands for. Any other field marked required only has to be filled.
 */
export function validateInlineForm(
  data: InlineFormData,
  values: InlineFormValues,
): InlineFormErrors {
  const screenErrors =
    data.intent === "draftRole"
      ? draftRoleErrors(values)
      : companyErrors(values);
  const errors: Record<string, InlineFormFieldError> = {};

  for (const field of data.fields) {
    const error =
      screenErrors[field.key] ??
      (field.required && isBlank(values[field.key]) ? "required" : undefined);

    if (error !== undefined) errors[field.key] = error;
  }

  return errors;
}

/** The first failing field, in the order the payload lists them. */
export function firstInvalidKey(
  data: InlineFormData,
  errors: InlineFormErrors,
): string | null {
  return data.fields.find(({ key }) => errors[key] !== undefined)?.key ?? null;
}

/** The values as the chat would send them: trimmed, with known companies in their own spelling. */
export function submittedInlineFormValues(
  data: InlineFormData,
  values: InlineFormValues,
): InlineFormValues {
  const submitted: Record<string, string> = {};

  for (const field of data.fields) {
    const typed = (values[field.key] ?? "").trim();

    submitted[field.key] =
      field.key === "company"
        ? (findSampleCompany(typed)?.name ?? typed)
        : field.key === "name"
          ? (normalizeSampleCompanyName(typed) ?? typed)
          : typed;
  }

  return submitted;
}
