/**
 * Pure normalization for the A1 Create Role boundary. The application and
 * database layers receive one canonical shape, while failures identify only a
 * field and a stable code so names, email addresses, URLs, and JD content never
 * need to appear in an error or log record.
 */

export type RoleIntakeInput = Readonly<{
  hiringManagerEmail: unknown;
  hiringManagerName: unknown;
  jobDescriptionMode: unknown;
  jobDescriptionValue: unknown;
  schedulingUrl: unknown;
  title: unknown;
  weeklyApprovalTarget: unknown;
}>;

export type RoleCompanySelectionInput =
  | Readonly<{ companyId: unknown; kind: "existing" }>
  | Readonly<{
      kind: "new";
      name: unknown;
      primaryDomain: unknown;
      trainingUse: unknown;
    }>;

export type NormalizedRoleCompanySelection =
  | Readonly<{ companyId: string; kind: "existing" }>
  | Readonly<{
      kind: "new";
      name: string;
      primaryDomain: string | null;
      trainingUse: "allowed" | "denied";
    }>;

export type RoleCompanySelectionValidationField =
  | "company"
  | "company_name"
  | "company_primary_domain"
  | "company_training_use";

export type RoleCompanySelectionValidationError = Readonly<{
  code:
    | "invalid_role_company_name"
    | "invalid_role_company_primary_domain"
    | "invalid_role_company_selection"
    | "invalid_role_company_training_use"
    | "role_company_name_required";
  field: RoleCompanySelectionValidationField;
  kind: "validation";
}>;

export type RoleCompanySelectionValidationResult =
  | Readonly<{ ok: true; value: NormalizedRoleCompanySelection }>
  | Readonly<{ error: RoleCompanySelectionValidationError; ok: false }>;

export type NormalizedRoleJobDescription =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "pasted_text"; text: string }>
  | Readonly<{ kind: "url"; sourceUrl: string }>;

export type NormalizedRoleIntake = Readonly<{
  hiringManagerEmail: string | null;
  hiringManagerName: string | null;
  jobDescription: NormalizedRoleJobDescription;
  schedulingUrl: string | null;
  title: string;
  weeklyApprovalTarget: number;
}>;

export type RoleIntakeValidationField =
  | "hiring_manager_email"
  | "hiring_manager_name"
  | "job_description"
  | "job_description_mode"
  | "scheduling_url"
  | "title"
  | "weekly_approval_target";

export type RoleIntakeValidationError = Readonly<{
  code:
    | "invalid_role_hiring_manager_email"
    | "invalid_role_hiring_manager_name"
    | "invalid_role_job_description_mode"
    | "invalid_role_job_description_url"
    | "invalid_role_pasted_job_description"
    | "invalid_role_scheduling_url"
    | "invalid_role_title"
    | "invalid_role_weekly_approval_target"
    | "role_title_required";
  field: RoleIntakeValidationField;
  kind: "validation";
}>;

export type RoleIntakeValidationResult =
  | Readonly<{ ok: true; value: NormalizedRoleIntake }>
  | Readonly<{ error: RoleIntakeValidationError; ok: false }>;

export type NormalizedRoleHiringManager = Readonly<{
  hiringManagerEmail: string | null;
  hiringManagerName: string | null;
}>;

export type RoleHiringManagerValidationResult =
  | Readonly<{ ok: true; value: NormalizedRoleHiringManager }>
  | Readonly<{ error: RoleIntakeValidationError; ok: false }>;

export const roleWeeklyApprovalTargetMinimum = 1 as const;
export const roleWeeklyApprovalTargetMaximum = 50 as const;
/** What a Role starts with when the Member names no weekly approval target. */
export const roleWeeklyApprovalTargetDefault = 3 as const;
export const rolePastedJobDescriptionMaximumCharacters = 250_000 as const;
export const roleJobDescriptionUrlMaximumCharacters = 2_048 as const;

const maximumTitleLength = 200;
const maximumCompanyNameLength = 200;
const maximumCompanyPrimaryDomainLength = 253;
const maximumHiringManagerNameLength = 200;
const maximumHiringManagerEmailLength = 320;
const maximumSchedulingUrlLength = 2_048;
const boundaryWhitespacePattern = /^\s+|\s+$/gu;
const whitespaceRunPattern = /\s+/gu;
const whitespacePattern = /\s/u;
const backslashPattern = /\\/u;
const disallowedSingleLineControlPattern = /[\u0000-\u001f\u007f]/u;
const disallowedUrlControlPattern = /[\u0000-\u001f\u007f-\u009f]/u;
const disallowedMultilineControlPattern =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const visibleAsciiPattern = /^[\u0021-\u007e]+$/u;
const emailLocalPartPattern = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/u;
const emailDomainLabelPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function validationError(
  code: RoleIntakeValidationError["code"],
  field: RoleIntakeValidationField,
): RoleIntakeValidationError {
  return Object.freeze({ code, field, kind: "validation" });
}

const titleRequired = validationError("role_title_required", "title");
const invalidTitle = validationError("invalid_role_title", "title");
const invalidHiringManagerName = validationError(
  "invalid_role_hiring_manager_name",
  "hiring_manager_name",
);
const invalidHiringManagerEmail = validationError(
  "invalid_role_hiring_manager_email",
  "hiring_manager_email",
);
const invalidPastedJobDescription = validationError(
  "invalid_role_pasted_job_description",
  "job_description",
);
const invalidJobDescriptionMode = validationError(
  "invalid_role_job_description_mode",
  "job_description_mode",
);
const invalidJobDescriptionUrl = validationError(
  "invalid_role_job_description_url",
  "job_description",
);
const invalidSchedulingUrl = validationError(
  "invalid_role_scheduling_url",
  "scheduling_url",
);
const invalidWeeklyApprovalTarget = validationError(
  "invalid_role_weekly_approval_target",
  "weekly_approval_target",
);

type NormalizedField<T, E = RoleIntakeValidationError> =
  Readonly<{ ok: true; value: T }> | Readonly<{ error: E; ok: false }>;

function isBlankOptional(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" &&
      value.replaceAll(boundaryWhitespacePattern, "") === "")
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

const invalidCompanySelection = Object.freeze({
  code: "invalid_role_company_selection",
  field: "company",
  kind: "validation",
} as const satisfies RoleCompanySelectionValidationError);
const companyNameRequired = Object.freeze({
  code: "role_company_name_required",
  field: "company_name",
  kind: "validation",
} as const satisfies RoleCompanySelectionValidationError);
const invalidCompanyName = Object.freeze({
  code: "invalid_role_company_name",
  field: "company_name",
  kind: "validation",
} as const satisfies RoleCompanySelectionValidationError);
const invalidCompanyPrimaryDomain = Object.freeze({
  code: "invalid_role_company_primary_domain",
  field: "company_primary_domain",
  kind: "validation",
} as const satisfies RoleCompanySelectionValidationError);

const invalidCompanyTrainingUse = Object.freeze({
  code: "invalid_role_company_training_use",
  field: "company_training_use",
  kind: "validation",
} as const satisfies RoleCompanySelectionValidationError);

export function normalizeCompanyName(
  value: unknown,
): NormalizedField<string, RoleCompanySelectionValidationError> {
  if (isBlankOptional(value)) {
    return Object.freeze({ error: companyNameRequired, ok: false });
  }
  return normalizeSingleLine(
    value,
    maximumCompanyNameLength,
    invalidCompanyName,
  );
}

function isIpv4Literal(hostname: string): boolean {
  const labels = hostname.split(".");
  return (
    labels.length === 4 && labels.every((label) => /^\d{1,3}$/u.test(label))
  );
}

export function normalizeCompanyPrimaryDomain(
  value: unknown,
): NormalizedField<string | null, RoleCompanySelectionValidationError> {
  if (isBlankOptional(value)) {
    return Object.freeze({ ok: true, value: null });
  }
  if (typeof value !== "string") {
    return Object.freeze({ error: invalidCompanyPrimaryDomain, ok: false });
  }

  const candidate = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "")
    .toLowerCase();
  const labels = candidate.split(".");
  if (
    candidate === "" ||
    candidate.length > maximumCompanyPrimaryDomainLength ||
    whitespacePattern.test(candidate) ||
    disallowedUrlControlPattern.test(candidate) ||
    candidate.includes(":") ||
    candidate.includes("/") ||
    candidate.includes("\\") ||
    candidate.includes("@") ||
    labels.length < 2 ||
    labels.some(
      (label) => label.length > 63 || !emailDomainLabelPattern.test(label),
    ) ||
    isIpv4Literal(candidate)
  ) {
    return Object.freeze({ error: invalidCompanyPrimaryDomain, ok: false });
  }
  return Object.freeze({ ok: true, value: candidate });
}

/** Validate and canonicalize the existing/new Company choice for Role intake. */
export function normalizeRoleCompanySelection(
  input: unknown,
): RoleCompanySelectionValidationResult {
  if (!isRecord(input) || typeof input.kind !== "string") {
    return Object.freeze({ error: invalidCompanySelection, ok: false });
  }

  if (input.kind === "existing") {
    if (
      !hasExactKeys(input, ["companyId", "kind"]) ||
      typeof input.companyId !== "string" ||
      !canonicalUuidPattern.test(input.companyId)
    ) {
      return Object.freeze({ error: invalidCompanySelection, ok: false });
    }
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        companyId: input.companyId.toLowerCase(),
        kind: "existing" as const,
      }),
    });
  }

  if (
    input.kind !== "new" ||
    !hasExactKeys(input, ["kind", "name", "primaryDomain", "trainingUse"])
  ) {
    return Object.freeze({ error: invalidCompanySelection, ok: false });
  }

  const name = normalizeCompanyName(input.name);
  if (!name.ok) return name;
  const primaryDomain = normalizeCompanyPrimaryDomain(input.primaryDomain);
  if (!primaryDomain.ok) return primaryDomain;
  // A new Company records an explicit choice. There is no default, so a
  // missing value never reads as consent.
  if (input.trainingUse !== "allowed" && input.trainingUse !== "denied") {
    return Object.freeze({ error: invalidCompanyTrainingUse, ok: false });
  }
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      kind: "new" as const,
      name: name.value,
      primaryDomain: primaryDomain.value,
      trainingUse: input.trainingUse,
    }),
  });
}

/** Share the authoritative required Company-name rule with the web form. */
export function isValidRoleCompanyName(value: unknown): boolean {
  return normalizeCompanyName(value).ok;
}

/** Share the authoritative optional hostname-only rule with the web form. */
export function isValidOptionalRoleCompanyPrimaryDomain(
  value: unknown,
): boolean {
  return normalizeCompanyPrimaryDomain(value).ok;
}

function normalizeSingleLine<E>(
  value: unknown,
  maximumLength: number,
  error: E,
): NormalizedField<string, E> {
  if (typeof value !== "string") {
    return Object.freeze({ error, ok: false });
  }

  const normalized = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "")
    .replaceAll(whitespaceRunPattern, " ");
  if (
    normalized === "" ||
    normalized.length > maximumLength ||
    disallowedSingleLineControlPattern.test(normalized)
  ) {
    return Object.freeze({ error, ok: false });
  }
  return Object.freeze({ ok: true, value: normalized });
}

function normalizeOptionalSingleLine(
  value: unknown,
  maximumLength: number,
  error: RoleIntakeValidationError,
): NormalizedField<string | null> {
  if (isBlankOptional(value)) {
    return Object.freeze({ ok: true, value: null });
  }
  return normalizeSingleLine(value, maximumLength, error);
}

function normalizeTitle(value: unknown): NormalizedField<string> {
  if (isBlankOptional(value)) {
    return Object.freeze({ error: titleRequired, ok: false });
  }
  return normalizeSingleLine(value, maximumTitleLength, invalidTitle);
}

function normalizeHiringManagerEmail(
  value: unknown,
): NormalizedField<string | null> {
  if (isBlankOptional(value)) {
    return Object.freeze({ ok: true, value: null });
  }
  if (typeof value !== "string") {
    return Object.freeze({ error: invalidHiringManagerEmail, ok: false });
  }

  const normalized = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "")
    .toLowerCase();
  const separator = normalized.indexOf("@");
  const localPart = normalized.slice(0, separator);
  const domain = normalized.slice(separator + 1);
  const domainLabels = domain.split(".");
  if (
    normalized.length < 3 ||
    normalized.length > maximumHiringManagerEmailLength ||
    !visibleAsciiPattern.test(normalized) ||
    separator <= 0 ||
    separator !== normalized.lastIndexOf("@") ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    !emailLocalPartPattern.test(localPart) ||
    domain.length > 253 ||
    domainLabels.length < 2 ||
    domainLabels.some(
      (label) => label.length > 63 || !emailDomainLabelPattern.test(label),
    )
  ) {
    return Object.freeze({ error: invalidHiringManagerEmail, ok: false });
  }
  return Object.freeze({ ok: true, value: normalized });
}

/** Share the authoritative optional-email rule with an interactive form. */
export function isValidOptionalRoleHiringManagerEmail(value: unknown): boolean {
  return normalizeHiringManagerEmail(value).ok;
}

/**
 * Normalize the optional hiring manager pair, at intake and when it is edited
 * later. A blank field is absent; the name is checked before the email.
 */
export function normalizeRoleHiringManager(
  input: Readonly<{ hiringManagerEmail: unknown; hiringManagerName: unknown }>,
): RoleHiringManagerValidationResult {
  const hiringManagerName = normalizeOptionalSingleLine(
    input.hiringManagerName,
    maximumHiringManagerNameLength,
    invalidHiringManagerName,
  );
  if (!hiringManagerName.ok) return hiringManagerName;

  const hiringManagerEmail = normalizeHiringManagerEmail(
    input.hiringManagerEmail,
  );
  if (!hiringManagerEmail.ok) return hiringManagerEmail;

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      hiringManagerEmail: hiringManagerEmail.value,
      hiringManagerName: hiringManagerName.value,
    }),
  });
}

function normalizePastedJobDescription(
  value: unknown,
): NormalizedField<string> {
  if (isBlankOptional(value)) {
    return Object.freeze({ error: invalidPastedJobDescription, ok: false });
  }
  if (
    typeof value !== "string" ||
    value.length > rolePastedJobDescriptionMaximumCharacters
  ) {
    return Object.freeze({ error: invalidPastedJobDescription, ok: false });
  }

  const normalized = value
    .normalize("NFKC")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll(boundaryWhitespacePattern, "");
  if (
    normalized === "" ||
    Array.from(normalized).length > rolePastedJobDescriptionMaximumCharacters ||
    disallowedMultilineControlPattern.test(normalized)
  ) {
    return Object.freeze({ error: invalidPastedJobDescription, ok: false });
  }
  return Object.freeze({ ok: true, value: normalized });
}

function isIpLiteralHostname(hostname: string): boolean {
  if (hostname.includes(":")) return true;

  const labels = hostname.split(".");
  return (
    labels.length === 4 &&
    labels.every((label) => {
      if (!/^\d{1,3}$/u.test(label)) return false;
      const value = Number(label);
      return value >= 0 && value <= 255;
    })
  );
}

function normalizeJobDescriptionUrl(value: unknown): NormalizedField<string> {
  if (
    typeof value !== "string" ||
    value.length > roleJobDescriptionUrlMaximumCharacters ||
    whitespacePattern.test(value) ||
    backslashPattern.test(value) ||
    disallowedUrlControlPattern.test(value)
  ) {
    return Object.freeze({ error: invalidJobDescriptionUrl, ok: false });
  }

  const candidate = value.normalize("NFKC");
  if (
    candidate === "" ||
    candidate.length > roleJobDescriptionUrlMaximumCharacters ||
    whitespacePattern.test(candidate) ||
    backslashPattern.test(candidate) ||
    disallowedUrlControlPattern.test(candidate)
  ) {
    return Object.freeze({ error: invalidJobDescriptionUrl, ok: false });
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return Object.freeze({ error: invalidJobDescriptionUrl, ok: false });
  }

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    url.hostname === "" ||
    isIpLiteralHostname(url.hostname)
  ) {
    return Object.freeze({ error: invalidJobDescriptionUrl, ok: false });
  }

  return Object.freeze({ ok: true, value: url.href });
}

/** Share the authoritative optional public-JD URL rule with the web form. */
export function isValidOptionalRoleJobDescriptionUrl(value: unknown): boolean {
  return isBlankOptional(value) || normalizeJobDescriptionUrl(value).ok;
}

function normalizeJobDescription(
  mode: unknown,
  value: unknown,
): NormalizedField<NormalizedRoleJobDescription> {
  if (mode !== "pasted_text" && mode !== "url") {
    return Object.freeze({ error: invalidJobDescriptionMode, ok: false });
  }
  if (isBlankOptional(value)) {
    return Object.freeze({ ok: true, value: Object.freeze({ kind: "none" }) });
  }

  if (mode === "pasted_text") {
    const pasted = normalizePastedJobDescription(value);
    return pasted.ok
      ? Object.freeze({
          ok: true,
          value: Object.freeze({ kind: "pasted_text", text: pasted.value }),
        })
      : pasted;
  }

  const sourceUrl = normalizeJobDescriptionUrl(value);
  return sourceUrl.ok
    ? Object.freeze({
        ok: true,
        value: Object.freeze({ kind: "url", sourceUrl: sourceUrl.value }),
      })
    : sourceUrl;
}

const googleAppointmentSchedulePath =
  /^\/calendar\/(?:u\/\d+\/)?appointments\/schedules\/[\w-]+\/?$/;
const googleAccountIndexPrefix = /^\/calendar\/u\/\d+\//;

/**
 * cal.com, Calendly and calendar.app.google serve only booking pages.
 * calendar.google.com also serves a person's private calendar, which a
 * candidate cannot open, so only its appointment schedule page counts.
 * `private.is_role_scheduling_url` holds the same rule for the database.
 */
function isSchedulingPage(url: URL): boolean {
  const { hostname } = url;
  if (hostname === "calendar.google.com") {
    return googleAppointmentSchedulePath.test(url.pathname);
  }
  return (
    hostname === "calendar.app.google" ||
    hostname === "cal.com" ||
    hostname.endsWith(".cal.com") ||
    hostname === "calendly.com" ||
    hostname.endsWith(".calendly.com")
  );
}

export function normalizeRoleSchedulingUrl(
  value: unknown,
): NormalizedField<string | null> {
  if (isBlankOptional(value)) {
    return Object.freeze({ ok: true, value: null });
  }
  if (typeof value !== "string") {
    return Object.freeze({ error: invalidSchedulingUrl, ok: false });
  }

  const candidate = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "");
  if (
    candidate.length > maximumSchedulingUrlLength ||
    whitespacePattern.test(candidate) ||
    disallowedSingleLineControlPattern.test(candidate)
  ) {
    return Object.freeze({ error: invalidSchedulingUrl, ok: false });
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return Object.freeze({ error: invalidSchedulingUrl, ok: false });
  }

  const hasSchedulingPath = url.pathname
    .split("/")
    .some((segment) => segment !== "");
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    !isSchedulingPage(url) ||
    !hasSchedulingPath
  ) {
    return Object.freeze({ error: invalidSchedulingUrl, ok: false });
  }

  // `/u/<n>/` names the copier's signed-in Google account, not the page; Google
  // redirects every visitor to the same page without it.
  if (url.hostname === "calendar.google.com") {
    url.pathname = url.pathname.replace(googleAccountIndexPrefix, "/calendar/");
  }

  return Object.freeze({ ok: true, value: url.href });
}

/** Share the authoritative optional scheduling-link rule with the web form. */
export function isValidOptionalRoleSchedulingUrl(value: unknown): boolean {
  return normalizeRoleSchedulingUrl(value).ok;
}

function normalizeWeeklyApprovalTarget(
  value: unknown,
): NormalizedField<number> {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < roleWeeklyApprovalTargetMinimum ||
    value > roleWeeklyApprovalTargetMaximum
  ) {
    return Object.freeze({ error: invalidWeeklyApprovalTarget, ok: false });
  }
  return Object.freeze({ ok: true, value });
}

/** Normalize the complete Draft Role intake in deterministic field order. */
export function normalizeRoleIntake(
  input: RoleIntakeInput,
): RoleIntakeValidationResult {
  if (typeof input !== "object" || input === null) {
    return Object.freeze({ error: invalidTitle, ok: false });
  }

  const title = normalizeTitle(input.title);
  if (!title.ok) return title;

  const hiringManager = normalizeRoleHiringManager(input);
  if (!hiringManager.ok) return hiringManager;

  const jobDescription = normalizeJobDescription(
    input.jobDescriptionMode,
    input.jobDescriptionValue,
  );
  if (!jobDescription.ok) return jobDescription;

  const schedulingUrl = normalizeRoleSchedulingUrl(input.schedulingUrl);
  if (!schedulingUrl.ok) return schedulingUrl;

  const weeklyApprovalTarget = normalizeWeeklyApprovalTarget(
    input.weeklyApprovalTarget,
  );
  if (!weeklyApprovalTarget.ok) return weeklyApprovalTarget;

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      hiringManagerEmail: hiringManager.value.hiringManagerEmail,
      hiringManagerName: hiringManager.value.hiringManagerName,
      jobDescription: jobDescription.value,
      schedulingUrl: schedulingUrl.value,
      title: title.value,
      weeklyApprovalTarget: weeklyApprovalTarget.value,
    }),
  });
}
