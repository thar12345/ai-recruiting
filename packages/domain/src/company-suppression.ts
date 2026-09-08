/**
 * Suppression is the one product rule the PRD marks non-negotiable: a person a
 * Company has told us not to contact must be blocked when candidates surface
 * and again before anything sends (V1-SRC-19/20). Both checks read one list per
 * Company, so the matching key has to be decided in exactly one place — here.
 *
 * Everything in this module is a pure decision over already-loaded rows. It is
 * framework-free so the surface-time caller, the send-time caller, and the
 * eventual `private.apply_company_suppression` SQL function can all agree on
 * what "the same person" means without agreeing on a runtime.
 *
 * Two normalization choices are deliberate and both err toward suppressing
 * more people rather than fewer, because the cost of an unnecessary skip is a
 * candidate we do not contact, while the cost of a miss is contacting someone
 * after promising not to:
 *
 * - Email comparison is case-insensitive across the whole address. RFC 5321
 *   leaves the local part case-sensitive, but no mailbox provider we send
 *   through treats it that way, and a CPL retyping an address does not
 *   reproduce its casing.
 * - Plus-addressing is stripped, per RFC 5233 subaddressing. `a+warp@x.com`
 *   and `a@x.com` are one mailbox everywhere subaddressing exists.
 *
 * Gmail's dot-folding is deliberately *not* applied. Dot-insensitivity is one
 * provider's convention; applying it universally would collapse genuinely
 * distinct mailboxes at every other provider, which suppresses people no one
 * asked us to suppress.
 */

export type SuppressionIdentifierKind = "email" | "linkedin_url";

/**
 * M8 rewrote the stored vocabulary to client_dnc, manual, complaint,
 * not_interested and other. `bounce` and `unsubscribe` are retired and the
 * database constraint now refuses them, but they remain representable here
 * because the triggered-suppression writer still produces `unsubscribe`;
 * removing them belongs with that writer rather than ahead of it.
 */
export type SuppressionReason =
  | "bounce"
  | "client_dnc"
  | "complaint"
  | "manual"
  | "not_interested"
  | "other"
  | "unsubscribe";

export type SuppressionActor =
  | Readonly<{ externalActorId: string; kind: "external_user" }>
  | Readonly<{ kind: "member"; memberId: string }>
  | Readonly<{ kind: "person"; personId: string }>
  | Readonly<{ kind: "provider"; providerConnectionId: string }>
  | Readonly<{ kind: "system" }>;

/**
 * One identifier as it is stored: the value the operator typed, kept for the
 * list, plus the single value every comparison uses.
 */
export type NormalizedSuppressionIdentifier = Readonly<{
  kind: SuppressionIdentifierKind;
  normalizedValue: string;
  rawValue: string;
}>;

/** The comparison half of an identifier, which is all a check needs. */
export type SuppressionIdentifierKey = Readonly<{
  kind: SuppressionIdentifierKind;
  normalizedValue: string;
}>;

export type SuppressionIdentifierError = Readonly<{
  code: "invalid_suppression_email" | "invalid_suppression_linkedin_url";
  kind: "validation";
}>;

export type SuppressionIdentifierResult =
  | Readonly<{ ok: true; value: NormalizedSuppressionIdentifier }>
  | Readonly<{ error: SuppressionIdentifierError; ok: false }>;

export type SuppressionSubjectIntent = Readonly<{
  displayName: unknown;
  email: unknown;
  linkedInUrl: unknown;
  /** A known Person is a subject on its own; the schema requires one or the other. */
  personId: unknown;
  reasonNote: unknown;
}>;

export type ManualSuppressionIntent = Readonly<{
  displayName: unknown;
  email: unknown;
  linkedInUrl: unknown;
  reasonNote: unknown;
}>;

export type NormalizedSuppressionSubject = Readonly<{
  displayName: string | null;
  identifiers: readonly NormalizedSuppressionIdentifier[];
  personId: string | null;
  reasonNote: string | null;
}>;

export type NormalizedManualSuppression = Readonly<{
  displayName: string;
  identifiers: readonly NormalizedSuppressionIdentifier[];
  reasonNote: string | null;
}>;

export type SuppressionSubjectError = Readonly<{
  code:
    | "invalid_suppression_email"
    | "invalid_suppression_linkedin_url"
    | "invalid_suppression_name"
    | "invalid_suppression_note"
    | "suppression_subject_required";
  kind: "validation";
}>;

export type ManualSuppressionError = Readonly<{
  code: SuppressionSubjectError["code"] | "suppression_identifier_required";
  kind: "validation";
}>;

export type SuppressionSubjectResult =
  | Readonly<{ ok: true; value: NormalizedSuppressionSubject }>
  | Readonly<{ error: SuppressionSubjectError; ok: false }>;

export type ManualSuppressionResult =
  | Readonly<{ ok: true; value: NormalizedManualSuppression }>
  | Readonly<{ error: ManualSuppressionError; ok: false }>;

/**
 * One Company's suppression aggregate as a check sees it. Revoked rows are
 * kept rather than deleted, so `isActive` is part of the record instead of a
 * filter the caller is trusted to have applied.
 */
export type CompanySuppressionRecord = Readonly<{
  companyId: string;
  identifiers: readonly SuppressionIdentifierKey[];
  isActive: boolean;
  personId: string | null;
  suppressionId: string;
}>;

export type CompanySuppressionSubjectKeys = Readonly<{
  companyId: string;
  identifiers: readonly SuppressionIdentifierKey[];
  personId: string | null;
}>;

export type SuppressionCheckReason =
  /** The list could not be read. Fail closed rather than guess. */
  | "check_unavailable"
  | "identifier_match"
  /** An identifier we were asked to check could not be normalized. */
  | "identifier_unreadable"
  | "no_active_suppression"
  | "person_match"
  /** Nothing identifies the subject, so nothing can clear them. */
  | "subject_unresolved";

export type SuppressionCheckDecision = Readonly<{
  /**
   * The kind that matched, never the value. This decision is written to an
   * audit row and read in logs, and a suppressed person's address must not
   * travel with it.
   */
  matchedIdentifierKind: SuppressionIdentifierKind | null;
  matchedSuppressionId: string | null;
  outcome: "allowed" | "blocked";
  reason: SuppressionCheckReason;
}>;

/**
 * What an add resolves to against the `(company_id, kind, normalized_value)`
 * unique constraint. A repeat add is an outcome, never an error: the CPL asked
 * for a person to be suppressed and after the call they are.
 */
export type SuppressionAddPlan = Readonly<{
  attachIdentifiers: readonly NormalizedSuppressionIdentifier[];
  outcome:
    "already_suppressed" | "created" | "identifiers_added" | "reactivated";
  reactivateSuppressionIds: readonly string[];
  /** Null only when `outcome` is `created`. */
  targetSuppressionId: string | null;
}>;

export type SuppressionRevocationIntent = Readonly<{
  reasonNote: unknown;
  revokedByMemberId: unknown;
}>;

export type NormalizedSuppressionRevocation = Readonly<{
  reasonNote: string;
  revokedByMemberId: string;
}>;

export type SuppressionRevocationError = Readonly<{
  code: "suppression_note_required" | "suppression_revocation_member_required";
  kind: "validation";
}>;

export type SuppressionRevocationResult =
  | Readonly<{ ok: true; value: NormalizedSuppressionRevocation }>
  | Readonly<{ error: SuppressionRevocationError; ok: false }>;

const maximumRawInputLength = 2_048;
const maximumEmailLength = 320;
const maximumLinkedInSlugLength = 200;
const maximumDisplayNameLength = 200;
const maximumReasonNoteLength = 500;

const boundaryWhitespacePattern = /^\s+|\s+$/gu;
const whitespaceRunPattern = /\s+/gu;
const whitespacePattern = /\s/u;
/**
 * Tab through carriage return are left out: they are whitespace, and every
 * caller either collapses them (names, notes) or refuses any internal
 * whitespace outright (identifiers). The rest have no place in a stored value.
 */
const controlCharacterPattern = /[\u0000-\u0008\u000e-\u001f\u007f]/u;
const schemePattern = /^[a-z][a-z0-9+.-]*:/u;
const emailLocalPattern = /^[\p{L}\p{N}!#$%&'*+/=?^_`{|}~.-]+$/u;
const hostLabel = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?`;
const emailDomainPattern = new RegExp(
  `^${hostLabel}(?:\\.${hostLabel})+$`,
  "u",
);
const linkedInHostPattern = new RegExp(
  `^(?:${hostLabel}\\.)*linkedin\\.com$`,
  "u",
);
const linkedInSlugPattern = /^[\p{L}\p{N}_-]+$/u;

/**
 * Path segments LinkedIn puts in front of `/in/` on its mobile-web and lite
 * surfaces. Anything else before `/in/` is a different kind of URL and is
 * refused rather than guessed at.
 */
const linkedInPathPrefixes: ReadonlySet<string> = new Set(["m", "mwlite"]);

export const suppressionReasons: readonly SuppressionReason[] = Object.freeze([
  "bounce",
  "client_dnc",
  "complaint",
  "manual",
  "not_interested",
  "other",
  "unsubscribe",
] as const);

export const suppressionIdentifierKinds: readonly SuppressionIdentifierKind[] =
  Object.freeze(["email", "linkedin_url"] as const);

const invalidEmail = Object.freeze({
  code: "invalid_suppression_email",
  kind: "validation",
} as const satisfies SuppressionIdentifierError);

const invalidLinkedInUrl = Object.freeze({
  code: "invalid_suppression_linkedin_url",
  kind: "validation",
} as const satisfies SuppressionIdentifierError);

const invalidName = Object.freeze({
  code: "invalid_suppression_name",
  kind: "validation",
} as const satisfies ManualSuppressionError);

const invalidNote = Object.freeze({
  code: "invalid_suppression_note",
  kind: "validation",
} as const satisfies ManualSuppressionError);

const identifierRequired = Object.freeze({
  code: "suppression_identifier_required",
  kind: "validation",
} as const satisfies ManualSuppressionError);

const subjectRequired = Object.freeze({
  code: "suppression_subject_required",
  kind: "validation",
} as const satisfies SuppressionSubjectError);

const revocationMemberRequired = Object.freeze({
  code: "suppression_revocation_member_required",
  kind: "validation",
} as const satisfies SuppressionRevocationError);

const revocationNoteRequired = Object.freeze({
  code: "suppression_note_required",
  kind: "validation",
} as const satisfies SuppressionRevocationError);

const subjectUnresolved = Object.freeze({
  matchedIdentifierKind: null,
  matchedSuppressionId: null,
  outcome: "blocked",
  reason: "subject_unresolved",
} as const satisfies SuppressionCheckDecision);

const noActiveSuppression = Object.freeze({
  matchedIdentifierKind: null,
  matchedSuppressionId: null,
  outcome: "allowed",
  reason: "no_active_suppression",
} as const satisfies SuppressionCheckDecision);

/**
 * The one text pre-pass every value goes through. NFKC first so visually
 * identical inputs from different keyboards compare equal, then the boundary
 * whitespace a paste always brings with it.
 */
function prepare(input: unknown): string | null {
  if (typeof input !== "string" || input.length > maximumRawInputLength) {
    return null;
  }

  const trimmed = input
    .normalize("NFKC")
    .replace(boundaryWhitespacePattern, "");
  return trimmed === "" || controlCharacterPattern.test(trimmed)
    ? null
    : trimmed;
}

function isProvided(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  return (
    typeof value !== "string" ||
    value.replace(boundaryWhitespacePattern, "") !== ""
  );
}

function sameIdentifier(
  first: SuppressionIdentifierKey,
  second: SuppressionIdentifierKey,
): boolean {
  return (
    first.kind === second.kind &&
    first.normalizedValue === second.normalizedValue
  );
}

/** Report whether a value is one of the six reasons the schema accepts. */
export function isSuppressionReason(
  value: unknown,
): value is SuppressionReason {
  return (
    typeof value === "string" &&
    (suppressionReasons as readonly string[]).includes(value)
  );
}

/**
 * Collapse one email address to the single value every comparison uses. See
 * the module comment for why casing and plus-addressing fold but dots do not.
 */
export function normalizeSuppressionEmail(
  input: unknown,
): SuppressionIdentifierResult {
  const rawValue = prepare(input);
  if (
    rawValue === null ||
    rawValue.length > maximumEmailLength ||
    whitespacePattern.test(rawValue)
  ) {
    return Object.freeze({ error: invalidEmail, ok: false });
  }

  const lowered = rawValue.toLowerCase();
  const separator = lowered.indexOf("@");
  if (separator === -1 || lowered.indexOf("@", separator + 1) !== -1) {
    return Object.freeze({ error: invalidEmail, ok: false });
  }

  const local = lowered.slice(0, separator);
  const domain = lowered.slice(separator + 1);
  if (
    !emailLocalPattern.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !emailDomainPattern.test(domain)
  ) {
    return Object.freeze({ error: invalidEmail, ok: false });
  }

  const subaddress = local.indexOf("+");
  const mailbox = subaddress === -1 ? local : local.slice(0, subaddress);
  if (mailbox === "" || mailbox.endsWith(".")) {
    return Object.freeze({ error: invalidEmail, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      kind: "email",
      normalizedValue: `${mailbox}@${domain}`,
      rawValue,
    }),
  });
}

/**
 * Collapse the many shapes a LinkedIn profile URL arrives in — scheme, `www.`
 * or a country subdomain, tracking query, fragment, mobile path prefix,
 * trailing slash, trailing sub-pages, percent-encoding — to
 * `linkedin.com/in/<slug>`.
 *
 * A bare slug with no host is refused: `jane-doe` could be anything, and
 * guessing at it is how a person who was never suppressed gets skipped.
 */
export function normalizeSuppressionLinkedInUrl(
  input: unknown,
): SuppressionIdentifierResult {
  const rawValue = prepare(input);
  if (rawValue === null || whitespacePattern.test(rawValue)) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }

  let remainder = rawValue.toLowerCase();
  if (remainder.startsWith("http://")) remainder = remainder.slice(7);
  else if (remainder.startsWith("https://")) remainder = remainder.slice(8);
  else if (schemePattern.test(remainder)) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }
  if (remainder.startsWith("//")) remainder = remainder.slice(2);

  const fragment = remainder.indexOf("#");
  if (fragment !== -1) remainder = remainder.slice(0, fragment);
  const query = remainder.indexOf("?");
  if (query !== -1) remainder = remainder.slice(0, query);

  const pathStart = remainder.indexOf("/");
  if (pathStart === -1) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }
  if (!linkedInHostPattern.test(remainder.slice(0, pathStart))) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }

  const segments = remainder
    .slice(pathStart)
    .split("/")
    .filter((segment) => segment !== "");
  while (segments.length > 0 && linkedInPathPrefixes.has(segments[0] ?? "")) {
    segments.shift();
  }
  const profileSegment = segments[0] === "in" ? segments[1] : undefined;
  if (profileSegment === undefined) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }

  let slug: string;
  try {
    slug = decodeURIComponent(profileSegment).normalize("NFKC").toLowerCase();
  } catch {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }
  if (
    slug.length > maximumLinkedInSlugLength ||
    !linkedInSlugPattern.test(slug)
  ) {
    return Object.freeze({ error: invalidLinkedInUrl, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      kind: "linkedin_url",
      normalizedValue: `linkedin.com/in/${slug}`,
      rawValue,
    }),
  });
}

/** Normalize one identifier of a caller-declared kind. */
export function normalizeSuppressionIdentifier(
  kind: SuppressionIdentifierKind,
  input: unknown,
): SuppressionIdentifierResult {
  return kind === "email"
    ? normalizeSuppressionEmail(input)
    : normalizeSuppressionLinkedInUrl(input);
}

function normalizeDisplayName(input: unknown): string | null {
  const prepared = prepare(input);
  if (prepared === null) return null;

  const collapsed = prepared.replace(whitespaceRunPattern, " ");
  return collapsed.length > maximumDisplayNameLength ? null : collapsed;
}

/** `undefined` reports a value that was supplied and cannot be stored. */
function normalizeReasonNote(input: unknown): string | null | undefined {
  if (input === null || input === undefined) return null;
  if (typeof input !== "string") return undefined;
  if (input.replace(boundaryWhitespacePattern, "") === "") return null;

  const prepared = prepare(input);
  if (prepared === null) return undefined;

  const collapsed = prepared.replace(whitespaceRunPattern, " ");
  return collapsed.length > maximumReasonNoteLength ? undefined : collapsed;
}

/**
 * Validate any suppression subject, whoever asked for it. The schema's write
 * precondition is "a Person or at least one identifier", and that is the rule
 * enforced here.
 *
 * A value that was supplied and cannot be understood is refused rather than
 * dropped. Silently ignoring a malformed LinkedIn URL would record a
 * suppression that does not cover the person it was meant to cover, and
 * nothing downstream would ever notice.
 */
export function evaluateSuppressionSubject(
  intent: SuppressionSubjectIntent,
): SuppressionSubjectResult {
  const displayName = isProvided(intent.displayName)
    ? normalizeDisplayName(intent.displayName)
    : null;
  if (isProvided(intent.displayName) && displayName === null) {
    return Object.freeze({ error: invalidName, ok: false });
  }

  const reasonNote = normalizeReasonNote(intent.reasonNote);
  if (reasonNote === undefined) {
    return Object.freeze({ error: invalidNote, ok: false });
  }

  const identifiers: NormalizedSuppressionIdentifier[] = [];
  if (isProvided(intent.email)) {
    const email = normalizeSuppressionEmail(intent.email);
    if (!email.ok) return Object.freeze({ error: invalidEmail, ok: false });
    identifiers.push(email.value);
  }
  if (isProvided(intent.linkedInUrl)) {
    const linkedIn = normalizeSuppressionLinkedInUrl(intent.linkedInUrl);
    if (!linkedIn.ok) {
      return Object.freeze({ error: invalidLinkedInUrl, ok: false });
    }
    identifiers.push(linkedIn.value);
  }

  const personId = prepare(intent.personId);
  if (personId === null && identifiers.length === 0) {
    return Object.freeze({ error: subjectRequired, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      displayName,
      identifiers: Object.freeze(identifiers),
      personId,
      reasonNote,
    }),
  });
}

/**
 * Validate the CPL's manual add (V1-OUT-25). No Person is known yet, so the
 * form's own rule is stricter than the schema's: a name is required, and at
 * least one identifier must be given — either suffices, both are allowed.
 */
export function evaluateManualSuppressionIntent(
  intent: ManualSuppressionIntent,
): ManualSuppressionResult {
  const subject = evaluateSuppressionSubject({ ...intent, personId: null });
  if (!subject.ok) {
    return subject.error.code === "suppression_subject_required"
      ? Object.freeze({ error: identifierRequired, ok: false })
      : Object.freeze({ error: subject.error, ok: false });
  }
  if (subject.value.displayName === null) {
    return Object.freeze({ error: invalidName, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      displayName: subject.value.displayName,
      identifiers: subject.value.identifiers,
      reasonNote: subject.value.reasonNote,
    }),
  });
}

/**
 * Decide one suppression check against the rows the caller loaded.
 *
 * Company scope is applied here as well as in the query that produced the
 * rows: one list belongs to one Company, and a row from another Company can
 * never match no matter how it reached this function.
 */
export function evaluateSuppressionMatch(
  subject: CompanySuppressionSubjectKeys,
  records: readonly CompanySuppressionRecord[],
): SuppressionCheckDecision {
  if (subject.personId === null && subject.identifiers.length === 0) {
    return subjectUnresolved;
  }

  const scoped = records.filter(
    (record) => record.isActive && record.companyId === subject.companyId,
  );

  if (subject.personId !== null) {
    const match = scoped.find((record) => record.personId === subject.personId);
    if (match !== undefined) {
      return Object.freeze({
        matchedIdentifierKind: null,
        matchedSuppressionId: match.suppressionId,
        outcome: "blocked",
        reason: "person_match",
      });
    }
  }

  for (const identifier of subject.identifiers) {
    const match = scoped.find((record) =>
      record.identifiers.some((held) => sameIdentifier(held, identifier)),
    );
    if (match !== undefined) {
      return Object.freeze({
        matchedIdentifierKind: identifier.kind,
        matchedSuppressionId: match.suppressionId,
        outcome: "blocked",
        reason: "identifier_match",
      });
    }
  }

  return noActiveSuppression;
}

/**
 * Resolve an add against the rows already held for this Company. This mirrors
 * what `private.apply_company_suppression` must do inside its transaction:
 * reuse the aggregate an identifier already belongs to, attach only the
 * identifiers that are new, and bring a revoked aggregate back rather than
 * writing a second one the unique constraint would reject anyway.
 */
export function reconcileSuppressionAdd(
  companyId: string,
  records: readonly CompanySuppressionRecord[],
  identifiers: readonly NormalizedSuppressionIdentifier[],
): SuppressionAddPlan {
  const matched = records
    .filter(
      (record) =>
        record.companyId === companyId &&
        record.identifiers.some((held) =>
          identifiers.some((candidate) => sameIdentifier(held, candidate)),
        ),
    )
    .toSorted((first, second) =>
      first.suppressionId < second.suppressionId ? -1 : 1,
    );

  const target = matched[0];
  if (target === undefined) {
    return Object.freeze({
      attachIdentifiers: Object.freeze([...identifiers]),
      outcome: "created",
      reactivateSuppressionIds: Object.freeze([]),
      targetSuppressionId: null,
    });
  }

  const attachIdentifiers = identifiers.filter(
    (candidate) =>
      !matched.some((record) =>
        record.identifiers.some((held) => sameIdentifier(held, candidate)),
      ),
  );
  const reactivateSuppressionIds = matched
    .filter((record) => !record.isActive)
    .map((record) => record.suppressionId);

  return Object.freeze({
    attachIdentifiers: Object.freeze(attachIdentifiers),
    outcome:
      reactivateSuppressionIds.length > 0
        ? "reactivated"
        : attachIdentifiers.length > 0
          ? "identifiers_added"
          : "already_suppressed",
    reactivateSuppressionIds: Object.freeze(reactivateSuppressionIds),
    targetSuppressionId: target.suppressionId,
  });
}

/**
 * Validate a revocation before it is issued. `revoked_at` and
 * `revoked_by_member_id` are one paired check constraint in the schema, and
 * the note is what makes an un-suppression auditable, so both are required
 * here rather than discovered as a constraint violation.
 */
export function evaluateSuppressionRevocation(
  intent: SuppressionRevocationIntent,
): SuppressionRevocationResult {
  const revokedByMemberId = prepare(intent.revokedByMemberId);
  if (revokedByMemberId === null || whitespacePattern.test(revokedByMemberId)) {
    return Object.freeze({ error: revocationMemberRequired, ok: false });
  }

  const reasonNote = normalizeReasonNote(intent.reasonNote);
  if (reasonNote === undefined || reasonNote === null) {
    return Object.freeze({ error: revocationNoteRequired, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({ reasonNote, revokedByMemberId }),
  });
}
