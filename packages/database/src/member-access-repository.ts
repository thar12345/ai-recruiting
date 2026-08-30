import type { MemberAccessPort } from "@provena/application";
import {
  normalizeMemberEmail,
  type ActiveMember,
  type VerifiedGoogleMemberReference,
} from "@provena/domain";

export type MemberAccessQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type MemberAccessErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function mapMemberRow(
  row: unknown,
  identity: VerifiedGoogleMemberReference,
): ActiveMember {
  if (
    !isRecord(row) ||
    typeof row.memberId !== "string" ||
    !uuidPattern.test(row.memberId) ||
    typeof row.authUserId !== "string" ||
    !uuidPattern.test(row.authUserId) ||
    row.authUserId !== identity.authUserId ||
    !isNullableString(row.displayName) ||
    !isNullableString(row.avatarUrl) ||
    typeof row.lockVersion !== "bigint" ||
    row.lockVersion < BigInt(0)
  ) {
    throw new Error("Invalid Member result.");
  }

  const email = normalizeMemberEmail(row.email);
  if (
    !email.ok ||
    email.value !== row.email ||
    email.value !== identity.email
  ) {
    throw new Error("Invalid Member result.");
  }

  return Object.freeze({
    authUserId: row.authUserId,
    avatarUrl: row.avatarUrl,
    displayName: row.displayName,
    email: email.value,
    id: row.memberId,
    lockVersion: row.lockVersion,
    status: "active",
  });
}

function mapOptionalMember(
  rows: unknown,
  identity: VerifiedGoogleMemberReference,
): ActiveMember | null {
  if (!Array.isArray(rows) || rows.length > 1) {
    throw new Error("Invalid Member result.");
  }
  const row = rows[0];
  return row === undefined ? null : mapMemberRow(row, identity);
}

export function createMemberAccessRepository(
  execute: MemberAccessQueryExecutor,
  createError: MemberAccessErrorFactory,
): MemberAccessPort {
  return Object.freeze({
    bindAuthenticatedMember: async (identity) => {
      try {
        const rows = await execute`
          select
            member.member_id as "memberId",
            member.auth_user_id as "authUserId",
            member.email,
            member.display_name as "displayName",
            member.avatar_url as "avatarUrl",
            member.lock_version as "lockVersion"
          from private.bind_authenticated_member(
            ${identity.authUserId}::pg_catalog.uuid,
            ${identity.email}::extensions.citext,
            ${identity.displayName}::pg_catalog.text,
            ${identity.avatarUrl}::pg_catalog.text
          ) as member
        `;
        return mapOptionalMember(rows, identity);
      } catch {
        throw createError();
      }
    },
    findActiveMember: async (identity) => {
      try {
        const rows = await execute`
          select
            member.member_id as "memberId",
            member.auth_user_id as "authUserId",
            member.email,
            member.display_name as "displayName",
            member.avatar_url as "avatarUrl",
            member.lock_version as "lockVersion"
          from private.find_active_member(
            ${identity.authUserId}::pg_catalog.uuid,
            ${identity.email}::extensions.citext
          ) as member
        `;
        return mapOptionalMember(rows, identity);
      } catch {
        throw createError();
      }
    },
  } satisfies MemberAccessPort);
}
