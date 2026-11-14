import { randomBytes } from "node:crypto";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { PlaywrightTestOptions } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

// A synthetic Member that signs in without Google, for the browser suites and
// for agent sessions, against the local stack only. Its identity is recorded as
// a Google one so Member admission and the app's session checks treat it like a
// real sign-in.

export const fixtureFailureMessage =
  "Synthetic authenticated browser setup failed.";
const cleanupFailureMessage = "Synthetic authenticated browser cleanup failed.";
export const expectedSupabaseUrl = "http://127.0.0.1:54321";

export const syntheticMemberDisplayName = "Synthetic Operator";

export type SyntheticPersona = Readonly<{
  displayName: string;
  emailPrefix: string;
  initials: string;
}>;

const e2ePersona: SyntheticPersona = Object.freeze({
  displayName: syntheticMemberDisplayName,
  emailPrefix: "e2e",
  initials: "SO",
});

export type SyntheticMember = Readonly<{
  displayName: string;
  email: string;
  initials: string;
}>;

export type BrowserStorageState = Exclude<
  PlaywrightTestOptions["storageState"],
  string | undefined
>;

export type FixtureIds = Readonly<{
  authUserId: string;
  identityId: string;
  memberId: string;
}>;

export type LocalAuthRuntime = Readonly<{
  publishableKey: string;
  supabaseUrl: string;
}>;

export type SyntheticSession = Readonly<{
  allowlistEmail: string;
  ids: FixtureIds;
  member: SyntheticMember;
  storageState: BrowserStorageState;
}>;

type CountRow = Readonly<{
  audit_events: string;
  auth_users: string;
  identities: string;
  members: string;
  refresh_tokens: string;
  sessions: string;
}>;

function failFixture(): never {
  throw new Error(fixtureFailureMessage);
}

function failCleanup(): never {
  throw new Error(cleanupFailureMessage);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function syntheticAllowlistEmail(
  persona: SyntheticPersona,
  memberId: string,
): string {
  return `${persona.emailPrefix}-allowlist-${memberId}@example.invalid`;
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function fixtureCounts(
  owner: Client,
  ids: FixtureIds,
  allowlistEmail: string,
): Promise<CountRow> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const memberResult = await owner.query<{
      readonly audit_events: string;
      readonly members: string;
    }>(
      `select
         (
           select pg_catalog.count(*)::text
           from app.members as member
           where member.id = $1::uuid
             or member.auth_user_id = $2::uuid
             or member.email = $3::extensions.citext
         ) as members,
         (
           select pg_catalog.count(*)::text
           from app.audit_events as audit_event
           where audit_event.member_id = $1::uuid
             and audit_event.resource_type = 'member'
             and audit_event.action = any(
               array[
                 'member.allowlist_created',
                 'member.allowlist_reactivated',
                 'member.allowlist_revoked'
               ]::text[]
             )
         ) as audit_events`,
      [ids.memberId, ids.authUserId, allowlistEmail],
    );
    await owner.query("reset role");
    const authResult = await owner.query<Omit<CountRow, "members">>(
      `select
         (
           select pg_catalog.count(*)::text
           from auth.users as auth_user
           where auth_user.id = $1::uuid
         ) as auth_users,
         (
           select pg_catalog.count(*)::text
           from auth.identities as identity
           where identity.id = $2::uuid
             or identity.user_id = $1::uuid
         ) as identities,
         (
           select pg_catalog.count(*)::text
           from auth.sessions as session
           where session.user_id = $1::uuid
         ) as sessions,
         (
           select pg_catalog.count(*)::text
           from auth.refresh_tokens as refresh_token
           where refresh_token.user_id = $1::text
         ) as refresh_tokens`,
      [ids.authUserId, ids.identityId],
    );
    await owner.query("commit");

    const applicationCounts = memberResult.rows[0];
    const authCounts = authResult.rows[0];
    if (applicationCounts === undefined || authCounts === undefined) {
      failFixture();
    }

    return Object.freeze({ ...authCounts, ...applicationCounts });
  } catch {
    await owner.query("rollback").catch(() => undefined);
    failFixture();
  }
}

function countsAreZero(counts: CountRow): boolean {
  return Object.values(counts).every((count) => count === "0");
}

async function createFixture(
  ids: FixtureIds,
  email: string,
  allowlistEmail: string,
  password: string,
  displayName: string,
): Promise<void> {
  try {
    await withOwnerClient("provena_e2e_auth_create", async (owner) => {
      if (!countsAreZero(await fixtureCounts(owner, ids, allowlistEmail))) {
        failFixture();
      }

      await owner.query("begin");
      try {
        const appMetadata = JSON.stringify({
          provider: "google",
          providers: ["google"],
        });
        const userMetadata = JSON.stringify({
          email,
          email_verified: true,
          full_name: displayName,
          name: displayName,
        });
        const identityData = JSON.stringify({
          email,
          email_verified: true,
          full_name: displayName,
          iss: "https://accounts.google.com",
          name: displayName,
          provider: "google",
          sub: ids.authUserId,
        });

        await owner.query(
          `insert into auth.users (
             instance_id,
             id,
             aud,
             role,
             email,
             encrypted_password,
             email_confirmed_at,
             confirmation_token,
             recovery_token,
             email_change_token_new,
             email_change,
             raw_app_meta_data,
             raw_user_meta_data,
             is_super_admin,
             created_at,
             updated_at,
             is_sso_user,
             is_anonymous
           )
           values (
             '00000000-0000-0000-0000-000000000000'::uuid,
             $1::uuid,
             'authenticated',
             'authenticated',
             $2::text,
             extensions.crypt($3::text, extensions.gen_salt('bf')),
             pg_catalog.transaction_timestamp(),
             '',
             '',
             '',
             '',
             $4::jsonb,
             $5::jsonb,
             false,
             pg_catalog.transaction_timestamp(),
             pg_catalog.transaction_timestamp(),
             false,
             false
           )`,
          [ids.authUserId, email, password, appMetadata, userMetadata],
        );
        await owner.query(
          `insert into auth.identities (
             id,
             provider_id,
             user_id,
             identity_data,
             provider,
             last_sign_in_at,
             created_at,
             updated_at
           )
           values (
             $1::uuid,
             $2::text,
             $2::uuid,
             $3::jsonb,
             'google',
             pg_catalog.transaction_timestamp(),
             pg_catalog.transaction_timestamp(),
             pg_catalog.transaction_timestamp()
           )`,
          [ids.identityId, ids.authUserId, identityData],
        );
        await owner.query("set local role provena_migrator");
        await owner.query(
          `insert into app.members (
             id,
             auth_user_id,
             email,
             display_name,
             avatar_url,
             status,
             last_authenticated_at
           )
           values (
             $1::uuid,
             $2::uuid,
             $3::extensions.citext,
             $4::text,
             null,
             'active'::app.member_status,
             pg_catalog.transaction_timestamp()
           )`,
          [ids.memberId, ids.authUserId, email, displayName],
        );
        await owner.query("commit");
      } catch {
        await owner.query("rollback").catch(() => undefined);
        failFixture();
      }
    });
  } catch {
    failFixture();
  }
}

export async function removeSyntheticMember(
  ids: FixtureIds,
  allowlistEmail: string,
): Promise<void> {
  try {
    await withOwnerClient("provena_e2e_auth_cleanup", async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local session_replication_role = replica");
        await owner.query("set local role provena_migrator");
        // A chat pilot enrollment keeps the Member row from being deleted.
        await owner.query(
          `delete from app.chat_pilot_members as pilot
           where pilot.member_id = $1::uuid`,
          [ids.memberId],
        );
        await owner.query(
          `delete from app.audit_events as audit_event
           where audit_event.member_id = $1::uuid
             and audit_event.resource_type = 'member'
             and audit_event.action = any(
               array[
                 'member.allowlist_created',
                 'member.allowlist_reactivated',
                 'member.allowlist_revoked'
               ]::text[]
             )`,
          [ids.memberId],
        );
        await owner.query(
          `delete from app.members as member
           where member.email = $1::extensions.citext
             and member.added_by_member_id = $2::uuid`,
          [allowlistEmail, ids.memberId],
        );
        await owner.query(
          `delete from app.members as member
           where member.id = $1::uuid
             and member.auth_user_id = $2::uuid`,
          [ids.memberId, ids.authUserId],
        );
        await owner.query("reset role");
        await owner.query("set local session_replication_role = origin");
        await owner.query(
          `delete from auth.refresh_tokens as refresh_token
           where refresh_token.user_id = $1::text`,
          [ids.authUserId],
        );
        await owner.query(
          `delete from auth.sessions as session
           where session.user_id = $1::uuid`,
          [ids.authUserId],
        );
        await owner.query(
          `delete from auth.identities as identity
           where identity.id = $1::uuid
             and identity.user_id = $2::uuid`,
          [ids.identityId, ids.authUserId],
        );
        await owner.query(
          `delete from auth.users as auth_user
           where auth_user.id = $1::uuid`,
          [ids.authUserId],
        );
        await owner.query("commit");
      } catch {
        await owner.query("rollback").catch(() => undefined);
        failCleanup();
      }

      if (!countsAreZero(await fixtureCounts(owner, ids, allowlistEmail))) {
        failCleanup();
      }
    });
  } catch {
    failCleanup();
  }
}

export async function revokeSyntheticMember(ids: FixtureIds): Promise<void> {
  try {
    await withOwnerClient("provena_e2e_auth_revoke", async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const result = await owner.query(
          `update app.members as member
           set
             status = 'revoked'::app.member_status,
             revoked_at = pg_catalog.transaction_timestamp(),
             lock_version = member.lock_version + 1,
             updated_at = pg_catalog.transaction_timestamp()
           where member.id = $1::uuid
             and member.auth_user_id = $2::uuid
             and member.status = 'active'::app.member_status`,
          [ids.memberId, ids.authUserId],
        );
        if (result.rowCount !== 1) failFixture();
        await owner.query("commit");
      } catch {
        await owner.query("rollback").catch(() => undefined);
        failFixture();
      }
    });
  } catch {
    failFixture();
  }
}

function parsePasswordGrant(
  value: unknown,
  expectedAuthUserId: string,
): Readonly<{ accessToken: string; refreshToken: string }> {
  if (!isRecord(value) || !isRecord(value.user)) failFixture();
  const accessToken = value.access_token;
  const refreshToken = value.refresh_token;
  if (
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    typeof refreshToken !== "string" ||
    refreshToken.length === 0 ||
    value.user.id !== expectedAuthUserId
  ) {
    failFixture();
  }

  return Object.freeze({ accessToken, refreshToken });
}

async function grantLocalPasswordSession(
  runtime: LocalAuthRuntime,
  authUserId: string,
  email: string,
  password: string,
): Promise<Readonly<{ accessToken: string; refreshToken: string }>> {
  if (runtime.supabaseUrl !== expectedSupabaseUrl) failFixture();

  let response: Response;
  try {
    response = await fetch(
      `${runtime.supabaseUrl}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          apikey: runtime.publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      },
    );
  } catch {
    failFixture();
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    failFixture();
  }
  if (!response.ok) failFixture();
  return parsePasswordGrant(payload, authUserId);
}

function sameSiteValue(
  value: CookieOptions["sameSite"],
): "Lax" | "None" | "Strict" {
  if (value === undefined || value === "lax") return "Lax";
  if (value === true || value === "strict") return "Strict";
  if (value === "none") return "None";
  failFixture();
}

function cookieExpiry(options: CookieOptions): number {
  if (options.maxAge !== undefined) {
    if (!Number.isFinite(options.maxAge) || options.maxAge <= 0) failFixture();
    return Math.floor(Date.now() / 1_000 + options.maxAge);
  }
  if (options.expires !== undefined) {
    const expires = options.expires.getTime() / 1_000;
    if (!Number.isFinite(expires) || expires <= Date.now() / 1_000) {
      failFixture();
    }
    return Math.floor(expires);
  }
  return -1;
}

function browserStorageState(
  cookies: ReadonlyMap<
    string,
    Readonly<{ name: string; options: CookieOptions; value: string }>
  >,
): BrowserStorageState {
  if (cookies.size === 0) failFixture();

  return Object.freeze({
    cookies: Array.from(cookies.values(), ({ name, options, value }) => {
      if (
        name.length === 0 ||
        value.length === 0 ||
        (options.domain !== undefined && options.domain !== "127.0.0.1") ||
        (options.path !== undefined && options.path !== "/") ||
        options.secure === true
      ) {
        failFixture();
      }

      return Object.freeze({
        name,
        value,
        domain: "127.0.0.1",
        path: "/",
        expires: cookieExpiry(options),
        httpOnly: options.httpOnly === true,
        secure: false,
        sameSite: sameSiteValue(options.sameSite),
      });
    }),
    origins: [],
  });
}

async function encodeSsrSession(
  runtime: LocalAuthRuntime,
  tokens: Readonly<{ accessToken: string; refreshToken: string }>,
  authUserId: string,
): Promise<BrowserStorageState> {
  const cookies = new Map<
    string,
    Readonly<{ name: string; options: CookieOptions; value: string }>
  >();

  try {
    const supabase = createServerClient(
      runtime.supabaseUrl,
      runtime.publishableKey,
      {
        cookieOptions: {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          secure: false,
        },
        cookies: {
          getAll: () =>
            Array.from(cookies.values(), ({ name, value }) => ({
              name,
              value,
            })),
          setAll: (cookiesToSet) => {
            for (const cookie of cookiesToSet) {
              cookies.set(
                cookie.name,
                Object.freeze({
                  name: cookie.name,
                  options: Object.freeze({ ...cookie.options }),
                  value: cookie.value,
                }),
              );
            }
          },
        },
      },
    );
    const { data, error } = await supabase.auth.setSession({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
    });
    if (
      error !== null ||
      data.session === null ||
      data.user?.id !== authUserId
    ) {
      failFixture();
    }
    return browserStorageState(cookies);
  } catch {
    failFixture();
  }
}

export async function createSyntheticSession(
  runtime: LocalAuthRuntime,
  ids: FixtureIds,
  persona: SyntheticPersona = e2ePersona,
): Promise<SyntheticSession> {
  const email = `${persona.emailPrefix}-${ids.memberId}@example.invalid`;
  const allowlistEmail = syntheticAllowlistEmail(persona, ids.memberId);
  const password = randomBytes(32).toString("base64url");

  await createFixture(
    ids,
    email,
    allowlistEmail,
    password,
    persona.displayName,
  );
  const tokens = await grantLocalPasswordSession(
    runtime,
    ids.authUserId,
    email,
    password,
  );
  const storageState = await encodeSsrSession(runtime, tokens, ids.authUserId);

  return Object.freeze({
    allowlistEmail,
    ids,
    member: Object.freeze({
      displayName: persona.displayName,
      email,
      initials: persona.initials,
    }),
    storageState,
  });
}
