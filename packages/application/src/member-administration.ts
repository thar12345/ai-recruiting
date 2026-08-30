import {
  normalizeMemberEmail,
  type AllowlistMember,
  type MemberEmailValidationError,
  type NormalizedMemberEmail,
} from "@provena/domain";

export type MemberAdministrationActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type AddAllowlistMemberCommand = MemberAdministrationActor &
  Readonly<{
    email: NormalizedMemberEmail;
  }>;

export type RevokeAllowlistMemberCommand = MemberAdministrationActor &
  Readonly<{
    expectedLockVersion: bigint;
    targetMemberId: string;
  }>;

export type AddAllowlistMemberPortResult =
  | Readonly<{
      member: AllowlistMember;
      outcome: "already_active" | "created" | "reactivated";
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_email" }>;

export type RevokeAllowlistMemberPortResult =
  | Readonly<{ member: AllowlistMember; outcome: "revoked" }>
  | Readonly<{
      outcome: "actor_forbidden" | "conflict" | "last_active";
    }>;

export interface MemberAdministrationPort {
  readonly addAllowlistMember: (
    command: AddAllowlistMemberCommand,
  ) => Promise<AddAllowlistMemberPortResult>;
  readonly listActiveMembers: (
    actor: MemberAdministrationActor,
  ) => Promise<readonly AllowlistMember[]>;
  readonly revokeAllowlistMember: (
    command: RevokeAllowlistMemberCommand,
  ) => Promise<RevokeAllowlistMemberPortResult>;
}

export type MemberAdministrationForbidden = Readonly<{
  code: "member_administration_forbidden";
  kind: "forbidden";
}>;

export type MemberVersionConflict = Readonly<{
  code: "member_version_conflict";
  kind: "conflict";
}>;

export type LastActiveMember = Readonly<{
  code: "last_active_member";
  kind: "final_member";
}>;

export type ListActiveAllowlistMembersResult =
  | Readonly<{ members: readonly AllowlistMember[]; ok: true }>
  | Readonly<{ error: MemberAdministrationForbidden; ok: false }>;

export type AddAllowlistMemberResult =
  | Readonly<{
      member: AllowlistMember;
      ok: true;
      outcome: "already_active" | "created" | "reactivated";
    }>
  | Readonly<{
      error: MemberAdministrationForbidden | MemberEmailValidationError;
      ok: false;
    }>;

export type RevokeAllowlistMemberResult =
  | Readonly<{
      member: AllowlistMember;
      ok: true;
      outcome: "revoked";
    }>
  | Readonly<{
      error:
        | LastActiveMember
        | MemberAdministrationForbidden
        | MemberVersionConflict;
      ok: false;
    }>;

const memberAdministrationForbidden = Object.freeze({
  code: "member_administration_forbidden",
  kind: "forbidden",
} as const satisfies MemberAdministrationForbidden);

const memberVersionConflict = Object.freeze({
  code: "member_version_conflict",
  kind: "conflict",
} as const satisfies MemberVersionConflict);

const lastActiveMember = Object.freeze({
  code: "last_active_member",
  kind: "final_member",
} as const satisfies LastActiveMember);

/** List the current allowlist only when the actor remains an active Member. */
export async function listActiveAllowlistMembers(
  members: Pick<MemberAdministrationPort, "listActiveMembers">,
  actor: MemberAdministrationActor,
): Promise<ListActiveAllowlistMembersResult> {
  const activeMembers = await members.listActiveMembers(actor);

  return activeMembers.length === 0
    ? Object.freeze({ error: memberAdministrationForbidden, ok: false })
    : Object.freeze({ members: activeMembers, ok: true });
}

/** Normalize one untrusted email before issuing the idempotent add command. */
export async function addAllowlistMember(
  members: Pick<MemberAdministrationPort, "addAllowlistMember">,
  actor: MemberAdministrationActor,
  email: unknown,
): Promise<AddAllowlistMemberResult> {
  const normalized = normalizeMemberEmail(email);
  if (!normalized.ok) {
    return Object.freeze({ error: normalized.error, ok: false });
  }

  const result = await members.addAllowlistMember({
    ...actor,
    email: normalized.value,
  });
  switch (result.outcome) {
    case "created":
    case "reactivated":
    case "already_active":
      return Object.freeze({
        member: result.member,
        ok: true,
        outcome: result.outcome,
      });
    case "actor_forbidden":
      return Object.freeze({
        error: memberAdministrationForbidden,
        ok: false,
      });
    case "invalid_email":
      return Object.freeze({ error: normalizedMemberEmailError, ok: false });
  }
}

const normalizedMemberEmailError = Object.freeze({
  code: "invalid_member_email",
  kind: "validation",
} as const satisfies MemberEmailValidationError);

/** Revoke one current allowlist entry through optimistic concurrency control. */
export async function revokeAllowlistMember(
  members: Pick<MemberAdministrationPort, "revokeAllowlistMember">,
  command: RevokeAllowlistMemberCommand,
): Promise<RevokeAllowlistMemberResult> {
  const result = await members.revokeAllowlistMember(command);
  switch (result.outcome) {
    case "revoked":
      return Object.freeze({
        member: result.member,
        ok: true,
        outcome: result.outcome,
      });
    case "actor_forbidden":
      return Object.freeze({
        error: memberAdministrationForbidden,
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: memberVersionConflict, ok: false });
    case "last_active":
      return Object.freeze({ error: lastActiveMember, ok: false });
  }
}
