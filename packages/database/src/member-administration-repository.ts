import type {
  AddAllowlistMemberPortResult,
  MemberAdministrationPort,
  RevokeAllowlistMemberPortResult,
} from "@provena/application";
import { normalizeMemberEmail, type AllowlistMember } from "@provena/domain";

export type MemberAdministrationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type MemberAdministrationErrorFactory = () => Error;

const maximumActiveMembers = 10_000;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const memberProjectionKeys = Object.freeze([
  "avatarUrl",
  "displayName",
  "email",
  "lockVersion",
  "memberId",
  "status",
] as const);
const commandResultKeys = Object.freeze([
  ...memberProjectionKeys,
  "outcome",
] as const);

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

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function mapMemberProjection(
  row: Readonly<Record<string, unknown>>,
  expectedStatus: AllowlistMember["status"],
): AllowlistMember {
  if (
    !isCanonicalUuid(row.memberId) ||
    !isNullableString(row.displayName) ||
    !isNullableString(row.avatarUrl) ||
    row.status !== expectedStatus ||
    typeof row.lockVersion !== "bigint" ||
    row.lockVersion < BigInt(0)
  ) {
    throw new Error("Invalid Member administration result.");
  }

  const email = normalizeMemberEmail(row.email);
  if (!email.ok || email.value !== row.email) {
    throw new Error("Invalid Member administration result.");
  }

  return Object.freeze({
    avatarUrl: row.avatarUrl,
    displayName: row.displayName,
    email: email.value,
    id: row.memberId,
    lockVersion: row.lockVersion,
    status: expectedStatus,
  });
}

function compareMembers(
  first: AllowlistMember,
  second: AllowlistMember,
): number {
  if (first.email < second.email) return -1;
  if (first.email > second.email) return 1;
  if (first.id < second.id) return -1;
  if (first.id > second.id) return 1;
  return 0;
}

function mapActiveMembers(
  rows: unknown,
  actorMemberId: string,
): readonly AllowlistMember[] {
  if (!Array.isArray(rows) || rows.length > maximumActiveMembers) {
    throw new Error("Invalid Member administration result.");
  }

  const ids = new Set<string>();
  const emails = new Set<string>();
  const members = rows.map((row) => {
    if (!isRecord(row) || !hasExactKeys(row, memberProjectionKeys)) {
      throw new Error("Invalid Member administration result.");
    }
    const member = mapMemberProjection(row, "active");
    if (ids.has(member.id) || emails.has(member.email)) {
      throw new Error("Invalid Member administration result.");
    }
    ids.add(member.id);
    emails.add(member.email);
    return member;
  });

  for (let index = 1; index < members.length; index += 1) {
    const previous = members[index - 1];
    const current = members[index];
    if (
      previous === undefined ||
      current === undefined ||
      compareMembers(previous, current) >= 0
    ) {
      throw new Error("Invalid Member administration result.");
    }
  }
  if (members.length > 0 && !ids.has(actorMemberId)) {
    throw new Error("Invalid Member administration result.");
  }

  return Object.freeze(members);
}

function mapSingleCommandRow(rows: unknown): Readonly<Record<string, unknown>> {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], commandResultKeys)
  ) {
    throw new Error("Invalid Member administration result.");
  }
  return rows[0];
}

function hasNullMemberProjection(
  row: Readonly<Record<string, unknown>>,
): boolean {
  return memberProjectionKeys.every((key) => row[key] === null);
}

function mapAddResult(
  rows: unknown,
  requestedEmail: string,
): AddAllowlistMemberPortResult {
  const row = mapSingleCommandRow(rows);
  switch (row.outcome) {
    case "created":
    case "reactivated":
    case "already_active": {
      const member = mapMemberProjection(row, "active");
      if (member.email !== requestedEmail) {
        throw new Error("Invalid Member administration result.");
      }
      return Object.freeze({ member, outcome: row.outcome });
    }
    case "actor_forbidden":
    case "invalid_email":
      if (!hasNullMemberProjection(row)) {
        throw new Error("Invalid Member administration result.");
      }
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid Member administration result.");
  }
}

function mapRevokeResult(
  rows: unknown,
  targetMemberId: string,
  expectedLockVersion: bigint,
): RevokeAllowlistMemberPortResult {
  const row = mapSingleCommandRow(rows);
  switch (row.outcome) {
    case "revoked": {
      const member = mapMemberProjection(row, "revoked");
      if (
        member.id !== targetMemberId ||
        member.lockVersion !== expectedLockVersion + BigInt(1)
      ) {
        throw new Error("Invalid Member administration result.");
      }
      return Object.freeze({ member, outcome: row.outcome });
    }
    case "actor_forbidden":
    case "conflict":
    case "last_active":
      if (!hasNullMemberProjection(row)) {
        throw new Error("Invalid Member administration result.");
      }
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid Member administration result.");
  }
}

export function createMemberAdministrationRepository(
  execute: MemberAdministrationQueryExecutor,
  createError: MemberAdministrationErrorFactory,
): MemberAdministrationPort {
  return Object.freeze({
    addAllowlistMember: async (command) => {
      try {
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const email = normalizeMemberEmail(command.email);
        if (
          actorAuthUserId === null ||
          actorMemberId === null ||
          !email.ok ||
          email.value !== command.email
        ) {
          throw new Error("Invalid Member administration command.");
        }
        const rows = await execute`
          select
            result.outcome,
            result.member_id as "memberId",
            result.email,
            result.display_name as "displayName",
            result.avatar_url as "avatarUrl",
            result.status,
            result.lock_version as "lockVersion"
          from private.manage_member_add(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${command.email}::extensions.citext
          ) as result
        `;
        return mapAddResult(rows, command.email);
      } catch {
        throw createError();
      }
    },
    listActiveMembers: async (actor) => {
      try {
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        if (actorAuthUserId === null || actorMemberId === null) {
          throw new Error("Invalid Member administration command.");
        }
        const rows = await execute`
          select
            member.member_id as "memberId",
            member.email,
            member.display_name as "displayName",
            member.avatar_url as "avatarUrl",
            member.status,
            member.lock_version as "lockVersion"
          from private.list_active_members(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid
          ) as member
          order by member.email collate pg_catalog."C", member.member_id
          fetch first 10001 rows only
        `;
        return mapActiveMembers(rows, actorMemberId);
      } catch {
        throw createError();
      }
    },
    revokeAllowlistMember: async (command) => {
      try {
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const targetMemberId = normalizeUuidInput(command.targetMemberId);
        if (
          actorAuthUserId === null ||
          actorMemberId === null ||
          targetMemberId === null ||
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error("Invalid Member administration command.");
        }
        const rows = await execute`
          select
            result.outcome,
            result.member_id as "memberId",
            result.email,
            result.display_name as "displayName",
            result.avatar_url as "avatarUrl",
            result.status,
            result.lock_version as "lockVersion"
          from private.manage_member_revoke(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${targetMemberId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.bigint
          ) as result
        `;
        return mapRevokeResult(
          rows,
          targetMemberId,
          command.expectedLockVersion,
        );
      } catch {
        throw createError();
      }
    },
  } satisfies MemberAdministrationPort);
}
