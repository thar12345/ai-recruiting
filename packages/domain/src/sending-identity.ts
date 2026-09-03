/**
 * PRD V1-OUT-1/2/3: the naming rules for the sending asset, and the sending
 * identity that rides on top of it.
 *
 * A mailbox may be named whatever the client asked for (PRD V1-OUT-2,
 * overridden 2026-09-01), so this module validates that a local part is a
 * deliverable address and nothing more. `sarah.chen` is as acceptable as
 * `recruiting`.
 *
 * '+' is the one character deliberately excluded from an otherwise permissive
 * rule, and not on taste: RFC 5233 gives it to subaddressing, and
 * `company-suppression` strips a plus-tag when deciding whether two addresses
 * are the same mailbox. A mailbox genuinely containing '+' would be collapsed
 * onto a different one by that check, which is a correctness problem rather
 * than a naming preference. The same shape is enforced by
 * `sending_inboxes_local_part_check`, and that refusal is the authority.
 */

export type SendingDomainName = string;

export type SendingIdentityError = Readonly<{
  code:
    | "invalid_inbox_local_part"
    | "invalid_sending_domain"
    | "invalid_sending_identity";
  kind: "validation";
}>;

export type SendingIdentityResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ error: SendingIdentityError; ok: false }>;

/**
 * The person a mailbox sends as. Two names rather than one display string
 * because the sending provider requires both per mailbox, refuses an order
 * whose last name is blank, and composes the From name from the pair; a title
 * such as "Head of Talent" belongs in the signature.
 */
export type SendingIdentity = Readonly<{
  firstName: string;
  lastName: string;
  signatureText: string;
}>;

const localPartPattern = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const domainLabelPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const boundaryWhitespacePattern =
  /^[\u0009-\u000d\u0020]+|[\u0009-\u000d\u0020]+$/gu;
const maximumLocalPartLength = 64;
const maximumDomainLength = 253;
const internalWhitespacePattern = /[\u0009-\u000d\u0020]+/gu;
const maximumNameLength = 60;
const maximumSignatureLength = 2_000;

/**
 * PRD V1-OUT-1: the lookalike pattern is `{client}careers.com`. The slug is the
 * Company's own, so the proposal stays predictable and the CPL can see exactly
 * what will be ordered before confirming.
 */
export const lookalikeDomainSuffix = "careers.com" as const;

const invalidLocalPart = Object.freeze({
  code: "invalid_inbox_local_part",
  kind: "validation",
} as const satisfies SendingIdentityError);

const invalidDomain = Object.freeze({
  code: "invalid_sending_domain",
  kind: "validation",
} as const satisfies SendingIdentityError);

const invalidIdentity = Object.freeze({
  code: "invalid_sending_identity",
  kind: "validation",
} as const satisfies SendingIdentityError);

function trimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "");
  return normalized === "" ? null : normalized;
}

/** A name with its inner runs of whitespace collapsed to one space. */
function collapsedName(value: unknown): string | null {
  return trimmed(value)?.replaceAll(internalWhitespacePattern, " ") ?? null;
}

export function normalizeInboxLocalPart(
  input: unknown,
): SendingIdentityResult<string> {
  const candidate = trimmed(input)?.toLowerCase() ?? null;
  if (
    candidate === null ||
    candidate.length > maximumLocalPartLength ||
    !localPartPattern.test(candidate)
  ) {
    return Object.freeze({ error: invalidLocalPart, ok: false });
  }
  return Object.freeze({ ok: true, value: candidate });
}

export function normalizeSendingDomainName(
  input: unknown,
): SendingIdentityResult<SendingDomainName> {
  const candidate = trimmed(input)?.toLowerCase() ?? null;
  const labels = candidate === null ? [] : candidate.split(".");
  if (
    candidate === null ||
    candidate.length > maximumDomainLength ||
    labels.length < 2 ||
    labels.some((label) => !domainLabelPattern.test(label) || label.length > 63)
  ) {
    return Object.freeze({ error: invalidDomain, ok: false });
  }
  return Object.freeze({ ok: true, value: candidate });
}

/**
 * Propose the lookalike domain for a Company slug. The proposal is a starting
 * point the CPL can overwrite, not a rule: the database contract is explicit
 * that domain naming is validated by application code rather than inferred
 * from the Company name.
 */
export function proposeLookalikeDomain(
  companySlug: unknown,
): SendingIdentityResult<SendingDomainName> {
  const slug = trimmed(companySlug)?.toLowerCase() ?? null;
  if (slug === null || !domainLabelPattern.test(slug)) {
    return Object.freeze({ error: invalidDomain, ok: false });
  }
  return normalizeSendingDomainName(`${slug}${lookalikeDomainSuffix}`);
}

export function composeInboxEmail(
  localPart: string,
  domainName: SendingDomainName,
): string {
  return `${localPart}@${domainName}`;
}

/**
 * PRD V1-OUT-3: the identity belongs to the mailbox and defaults to the Role's
 * hiring manager. The manager's name is split at its last space, so "Sarah
 * Chen" proposes Sarah / Chen and "Mary Anne Chen" proposes Mary Anne / Chen;
 * a single-token name leaves the last name empty so the dialog asks for it
 * rather than guessing. The signature is the full name over the Company. A
 * name the mailbox could not store is left empty for the same reason.
 */
export function defaultSendingIdentity(
  input: Readonly<{ companyName: unknown; hiringManagerName: unknown }>,
): SendingIdentityResult<SendingIdentity> {
  const company = trimmed(input.companyName);
  if (company === null) {
    return Object.freeze({ error: invalidIdentity, ok: false });
  }

  const manager = collapsedName(input.hiringManagerName);
  const boundary = manager?.lastIndexOf(" ") ?? -1;
  let firstName = manager === null ? "" : manager;
  let lastName = "";
  if (manager !== null && boundary !== -1) {
    firstName = manager.slice(0, boundary);
    lastName = manager.slice(boundary + 1);
  }
  if (firstName.length > maximumNameLength) firstName = "";
  if (lastName.length > maximumNameLength) lastName = "";

  const fullName = [firstName, lastName].filter((part) => part !== "");
  const signatureText = [fullName.join(" "), company]
    .filter((line) => line !== "")
    .join("\n");
  if (signatureText.length > maximumSignatureLength) {
    return Object.freeze({ error: invalidIdentity, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({ firstName, lastName, signatureText }),
  });
}

export function normalizeSendingIdentity(
  input: Readonly<{
    firstName: unknown;
    lastName: unknown;
    signatureText: unknown;
  }>,
): SendingIdentityResult<SendingIdentity> {
  const firstName = collapsedName(input.firstName);
  const lastName = collapsedName(input.lastName);
  const signatureText = trimmed(input.signatureText);
  if (
    firstName === null ||
    lastName === null ||
    signatureText === null ||
    firstName.length > maximumNameLength ||
    lastName.length > maximumNameLength ||
    signatureText.length > maximumSignatureLength
  ) {
    return Object.freeze({ error: invalidIdentity, ok: false });
  }
  return Object.freeze({
    ok: true,
    value: Object.freeze({ firstName, lastName, signatureText }),
  });
}
