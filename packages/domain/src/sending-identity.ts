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

export type SendingIdentity = Readonly<{
  senderDisplayName: string;
  signatureText: string;
}>;

const localPartPattern = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const domainLabelPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const boundaryWhitespacePattern =
  /^[\u0009-\u000d\u0020]+|[\u0009-\u000d\u0020]+$/gu;
const maximumLocalPartLength = 64;
const maximumDomainLength = 253;
const maximumDisplayNameLength = 120;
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
 * PRD V1-OUT-3: the display name and signature are per campaign and default to
 * the Role's hiring manager. Falling back to the Company name keeps the order
 * possible before intake has captured a hiring manager, and never produces the
 * empty From line the schema refuses anyway.
 */
export function defaultSendingIdentity(
  hiringManagerName: unknown,
  companyName: unknown,
): SendingIdentityResult<SendingIdentity> {
  const manager = trimmed(hiringManagerName);
  const company = trimmed(companyName);
  if (company === null || company.length > maximumDisplayNameLength) {
    return Object.freeze({ error: invalidIdentity, ok: false });
  }

  if (manager === null) {
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        senderDisplayName: company,
        signatureText: company,
      }),
    });
  }

  const senderDisplayName = `${manager} at ${company}`;
  if (senderDisplayName.length > maximumDisplayNameLength) {
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        senderDisplayName: manager,
        signatureText: manager,
      }),
    });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({ senderDisplayName, signatureText: manager }),
  });
}

export function normalizeSendingIdentity(
  senderDisplayName: unknown,
  signatureText: unknown,
): SendingIdentityResult<SendingIdentity> {
  const sender = trimmed(senderDisplayName);
  const signature = trimmed(signatureText);
  if (
    sender === null ||
    signature === null ||
    sender.length > maximumDisplayNameLength ||
    signature.length > maximumSignatureLength
  ) {
    return Object.freeze({ error: invalidIdentity, ok: false });
  }
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      senderDisplayName: sender,
      signatureText: signature,
    }),
  });
}
