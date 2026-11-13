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

/** What the acting Member's own session may know about themselves. */
export type ActingMember = Readonly<{
  /** Trimmed by the database door; null when the Member has no name. */
  displayName: string | null;
  memberId: string;
}>;

export type ActingMemberActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ActingMemberPortResult =
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ member: ActingMember; outcome: "loaded" }>;

/** Separate from `MemberAccessPort` so existing access fakes stay unchanged. */
export interface ActingMemberPort {
  readonly loadActingMember: (
    actor: ActingMemberActor,
  ) => Promise<ActingMemberPortResult>;
}

export type MemberAccessDenied = Readonly<{
  code: "member_access_denied";
  kind: "forbidden";
}>;

export type LoadActingMemberResult =
  | Readonly<{ error: MemberAccessDenied; ok: false }>
  | Readonly<{ member: ActingMember; ok: true }>;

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

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Load the acting Member's own identity, failing closed on a stale pair. */
export async function loadActingMember(
  members: ActingMemberPort,
  actor: ActingMemberActor,
): Promise<LoadActingMemberResult> {
  if (
    !canonicalUuidPattern.test(actor.actorMemberId) ||
    !canonicalUuidPattern.test(actor.actorAuthUserId)
  ) {
    return Object.freeze({ error: memberAccessDenied, ok: false });
  }
  const result = await members.loadActingMember({
    actorAuthUserId: actor.actorAuthUserId,
    actorMemberId: actor.actorMemberId,
  });
  return result.outcome === "loaded"
    ? Object.freeze({ member: result.member, ok: true })
    : Object.freeze({ error: memberAccessDenied, ok: false });
}
