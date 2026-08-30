import type {
  ActiveMember,
  VerifiedGoogleMemberIdentity,
  VerifiedGoogleMemberReference,
} from "@provena/domain";

export interface MemberAccessPort {
  readonly bindAuthenticatedMember: (
    identity: VerifiedGoogleMemberIdentity,
  ) => Promise<ActiveMember | null>;
  readonly findActiveMember: (
    identity: VerifiedGoogleMemberReference,
  ) => Promise<ActiveMember | null>;
}

export type MemberAccessDenied = Readonly<{
  code: "member_access_denied";
  kind: "forbidden";
}>;

export type MemberAccessResult =
  | Readonly<{ member: ActiveMember; ok: true }>
  | Readonly<{ error: MemberAccessDenied; ok: false }>;

const memberAccessDenied = Object.freeze({
  code: "member_access_denied",
  kind: "forbidden",
} as const satisfies MemberAccessDenied);

function toAccessResult(member: ActiveMember | null): MemberAccessResult {
  return member === null
    ? Object.freeze({ error: memberAccessDenied, ok: false })
    : Object.freeze({ member, ok: true });
}

/** Recheck that an authenticated identity still has an active Member binding. */
export async function authorizeActiveMember(
  members: Pick<MemberAccessPort, "findActiveMember">,
  identity: VerifiedGoogleMemberReference,
): Promise<MemberAccessResult> {
  return toAccessResult(
    await members.findActiveMember({
      authUserId: identity.authUserId,
      email: identity.email,
    }),
  );
}

/** Atomically bind the first verified Google login to its allowlisted Member. */
export async function bindFirstLoginMember(
  members: Pick<MemberAccessPort, "bindAuthenticatedMember">,
  identity: VerifiedGoogleMemberIdentity,
): Promise<MemberAccessResult> {
  return toAccessResult(await members.bindAuthenticatedMember(identity));
}
