import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import {
  authorizeActiveMember,
  diagnoseReadFailure,
  reportReadDiagnostic,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import type { ActiveMember } from "@provena/domain";
import {
  isAuthApiError,
  isAuthError,
  isAuthSessionMissingError,
} from "@supabase/supabase-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { parseVerifiedGoogleClaims } from "@/lib/auth/google-identity";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CurrentMember = Readonly<{
  avatarUrl: string | null;
  displayName: string | null;
  initials: string;
}>;

const unsafeProfileCharacterPattern = /\p{C}/u;
const unavailableMessage = "Authentication is unavailable.";

function isLocallyInvalidSession(error: unknown): boolean {
  return (
    isAuthSessionMissingError(error) ||
    (isAuthError(error) && error.name === "AuthInvalidJwtError")
  );
}

function safeDisplayName(displayName: string | null): string | null {
  if (displayName !== null) {
    const trimmed = displayName.trim();
    if (
      trimmed.length > 0 &&
      Array.from(trimmed).length <= 200 &&
      !unsafeProfileCharacterPattern.test(trimmed)
    ) {
      return trimmed;
    }
  }

  return null;
}

function safeAvatarUrl(value: string | null): string | null {
  if (
    value === null ||
    value.length === 0 ||
    value.length > 2_048 ||
    unsafeProfileCharacterPattern.test(value)
  ) {
    return null;
  }

  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.username === "" &&
      url.password === ""
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function firstInitial(value: string): string {
  for (const character of Array.from(value)) {
    if (/[\p{L}\p{N}]/u.test(character)) {
      return Array.from(character.toLocaleUpperCase("en-US"))[0] ?? character;
    }
  }
  return "";
}

function initialsFor(displayName: string | null): string {
  if (displayName === null) return "P";
  const words = displayName.split(/\s+/u);
  const first = words[0] ?? displayName;
  const last = words.length > 1 ? (words.at(-1) ?? first) : "";
  return `${firstInitial(first)}${firstInitial(last)}` || "P";
}

export function projectMemberIdentity(
  member: Readonly<{
    avatarUrl: string | null;
    displayName: string | null;
  }>,
): CurrentMember {
  const displayName = safeDisplayName(member.displayName);
  return Object.freeze({
    avatarUrl: safeAvatarUrl(member.avatarUrl),
    displayName,
    initials: initialsFor(displayName),
  });
}

export type ActiveMemberRead =
  | Readonly<{ member: ActiveMember; status: "active" }>
  | Readonly<{ status: "unauthenticated" }>
  | Readonly<{ status: "forbidden" }>
  /** The check could not run; `error` is whatever it raised. */
  | Readonly<{ error: unknown; status: "unavailable" }>;

const membersByRequest = new WeakMap<object, Promise<ActiveMemberRead>>();

function isServerRejection(error: unknown): boolean {
  return isAuthApiError(error) && [400, 401, 403].includes(error.status);
}

const unauthenticated = Object.freeze({ status: "unauthenticated" as const });
const forbidden = Object.freeze({ status: "forbidden" as const });

/**
 * Verify the Auth session locally and the active Member. Answers with a status
 * instead of redirecting, so a page can redirect and a Route Handler can answer
 * JSON with the same decision.
 */
async function readMember(): Promise<ActiveMemberRead> {
  let claimsResult: Awaited<
    ReturnType<
      Awaited<
        ReturnType<typeof createSupabaseServerClient>
      >["auth"]["getClaims"]
    >
  >;
  const diagnostics = await sourcingReadReporter();
  const startedAt = performance.now();
  try {
    const supabase = await createSupabaseServerClient();
    claimsResult = await supabase.auth.getClaims();
  } catch (error) {
    diagnoseReadFailure(error, diagnostics, "verified_user", "auth", startedAt);
    return Object.freeze({
      error: new Error(unavailableMessage),
      status: "unavailable" as const,
    });
  }
  const { data, error } = claimsResult;
  const authDenied =
    error !== null &&
    (isLocallyInvalidSession(error) || isServerRejection(error));
  if (error !== null || data === null) {
    reportReadDiagnostic(diagnostics, {
      operation: "verified_user",
      stage: "auth",
      elapsedMs: performance.now() - startedAt,
      outcome: authDenied || error === null ? "forbidden" : "failure",
      ...(error === null
        ? {}
        : {
            category: authDenied ? "permission" : "unexpected",
            code: authDenied ? "AUTH_DENIED" : "AUTH_UNAVAILABLE",
          }),
    });
    if (error === null) return unauthenticated;
    if (isLocallyInvalidSession(error)) return unauthenticated;
    if (isServerRejection(error)) return forbidden;
    return Object.freeze({
      error: new Error(unavailableMessage),
      status: "unavailable" as const,
    });
  }

  const identity = parseVerifiedGoogleClaims(data.claims);
  if (identity === null) {
    reportReadDiagnostic(diagnostics, {
      operation: "verified_user",
      stage: "auth",
      elapsedMs: performance.now() - startedAt,
      outcome: "forbidden",
      category: "schema_validation",
      code: "AUTH_CLAIMS_INVALID",
    });
    return forbidden;
  }
  // Symmetric or kid-less tokens make getClaims ask the Auth server, so the
  // diagnostic names the cases where this check costs a network round trip.
  const verifiedLocally =
    data.header.alg?.startsWith("HS") !== true && Boolean(data.header.kid);
  reportReadDiagnostic(diagnostics, {
    operation: "verified_user",
    stage: "auth",
    elapsedMs: performance.now() - startedAt,
    outcome: "success",
    ...(verifiedLocally ? {} : { code: "AUTH_SYMMETRIC_FALLBACK" }),
  });

  try {
    const database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    let result: Awaited<ReturnType<typeof authorizeActiveMember>>;
    try {
      result = await authorizeActiveMember(database, identity);
    } finally {
      await database.close();
    }
    return result.ok
      ? Object.freeze({ member: result.member, status: "active" as const })
      : forbidden;
  } catch (failure) {
    return Object.freeze({ error: failure, status: "unavailable" as const });
  }
}

/**
 * The active Member once per HTTP request, as a status. Next.js reuses one
 * request store, and so one headers object, for a Server Action and the
 * re-render that follows it, so keying on that object spans both without
 * module-level state. Without a request store the check runs unmemoised; it is
 * never skipped.
 */
export async function readActiveMember(): Promise<ActiveMemberRead> {
  await connection();
  let request: object;
  try {
    request = await headers();
  } catch {
    return readMember();
  }
  const pending = membersByRequest.get(request);
  if (pending !== undefined) return pending;
  const read = readMember();
  membersByRequest.set(request, read);
  return read;
}

/**
 * The active Member for a page or action: no session redirects to `/login`, a
 * Member who is not active or has no access to `/not-authorized`, and an
 * unavailable check raises.
 */
export async function requireActiveMember(): Promise<ActiveMember> {
  const read = await readActiveMember();
  if (read.status === "active") return read.member;
  if (read.status === "unauthenticated") redirect("/login");
  if (read.status === "forbidden") redirect("/not-authorized");
  throw read.error;
}

/** Project only the identity fields used by the shared application shell. */
export async function requireMember(): Promise<CurrentMember> {
  return projectMemberIdentity(await requireActiveMember());
}
