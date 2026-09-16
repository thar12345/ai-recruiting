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
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { parseVerifiedGoogleUser } from "@/lib/auth/google-identity";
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

async function loadActiveMember(): Promise<ActiveMember> {
  await connection();
  let authResult: Awaited<
    ReturnType<
      Awaited<ReturnType<typeof createSupabaseServerClient>>["auth"]["getUser"]
    >
  >;
  const diagnostics = await sourcingReadReporter();
  const startedAt = performance.now();
  try {
    const supabase = await createSupabaseServerClient();
    authResult = await supabase.auth.getUser();
  } catch (error) {
    diagnoseReadFailure(error, diagnostics, "verified_user", "auth", startedAt);
    throw new Error(unavailableMessage);
  }
  const authDenied =
    authResult.error !== null &&
    (isLocallyInvalidSession(authResult.error) ||
      (isAuthApiError(authResult.error) &&
        [400, 401, 403].includes(authResult.error.status)));
  reportReadDiagnostic(diagnostics, {
    operation: "verified_user",
    stage: "auth",
    elapsedMs: performance.now() - startedAt,
    outcome: authDenied
      ? "forbidden"
      : authResult.error !== null
        ? "failure"
        : authResult.data.user === null
          ? "forbidden"
          : "success",
    ...(authResult.error === null
      ? {}
      : {
          category: authDenied ? "permission" : "unexpected",
          code: authDenied ? "AUTH_DENIED" : "AUTH_UNAVAILABLE",
        }),
  });
  if (authResult.error !== null) {
    if (isLocallyInvalidSession(authResult.error)) redirect("/login");
    if (
      isAuthApiError(authResult.error) &&
      [400, 401, 403].includes(authResult.error.status)
    ) {
      redirect("/not-authorized");
    }
    throw new Error(unavailableMessage);
  }
  if (authResult.data.user === null) redirect("/login");

  const identity = parseVerifiedGoogleUser(authResult.data.user);
  if (identity === null) redirect("/not-authorized");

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
  if (!result.ok) redirect("/not-authorized");

  return result.member;
}

/** Verify the current Auth session and active Member once per server request. */
export const requireActiveMember = cache(loadActiveMember);

async function loadCurrentMember(): Promise<CurrentMember> {
  const member = await requireActiveMember();
  return projectMemberIdentity(member);
}

/** Project only the identity fields used by the shared application shell. */
export const requireMember = cache(loadCurrentMember);
