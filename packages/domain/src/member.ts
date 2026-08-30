const boundaryWhitespacePattern =
  /^[\u0009-\u000d\u0020]+|[\u0009-\u000d\u0020]+$/gu;
const visibleAsciiPattern = /^[\u0021-\u007e]+$/u;
const emailStructurePattern = /^[^@]+@[^@.]+(?:\.[^@.]+)+$/u;
const maximumEmailLength = 320;

declare const normalizedMemberEmailBrand: unique symbol;

export type NormalizedMemberEmail = string & {
  readonly [normalizedMemberEmailBrand]: true;
};

export type MemberEmailValidationError = Readonly<{
  code: "invalid_member_email";
  kind: "validation";
}>;

export type MemberEmailValidationResult =
  | Readonly<{ ok: true; value: NormalizedMemberEmail }>
  | Readonly<{ error: MemberEmailValidationError; ok: false }>;

export interface VerifiedGoogleMemberIdentity {
  readonly authUserId: string;
  readonly avatarUrl: string | null;
  readonly displayName: string | null;
  readonly email: NormalizedMemberEmail;
}

export type VerifiedGoogleMemberReference = Pick<
  VerifiedGoogleMemberIdentity,
  "authUserId" | "email"
>;

export interface ActiveMember {
  readonly authUserId: string;
  readonly avatarUrl: string | null;
  readonly displayName: string | null;
  readonly email: NormalizedMemberEmail;
  readonly id: string;
  readonly lockVersion: bigint;
  readonly status: "active";
}

export interface AllowlistMember {
  readonly avatarUrl: string | null;
  readonly displayName: string | null;
  readonly email: NormalizedMemberEmail;
  readonly id: string;
  readonly lockVersion: bigint;
  readonly status: "active" | "revoked";
}

const invalidMemberEmail = Object.freeze({
  code: "invalid_member_email",
  kind: "validation",
} as const satisfies MemberEmailValidationError);

/** Normalize and validate the one email representation used for Member access. */
export function normalizeMemberEmail(
  input: unknown,
): MemberEmailValidationResult {
  if (typeof input !== "string") {
    return Object.freeze({ error: invalidMemberEmail, ok: false });
  }

  const trimmed = input.replace(boundaryWhitespacePattern, "");
  if (
    trimmed.length < 3 ||
    trimmed.length > maximumEmailLength ||
    !visibleAsciiPattern.test(trimmed)
  ) {
    return Object.freeze({ error: invalidMemberEmail, ok: false });
  }

  const normalized = trimmed.toLowerCase();
  if (!emailStructurePattern.test(normalized)) {
    return Object.freeze({ error: invalidMemberEmail, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: normalized as NormalizedMemberEmail,
  });
}
