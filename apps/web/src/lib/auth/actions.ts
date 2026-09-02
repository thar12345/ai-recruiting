"use server";

import "server-only";

import {
  loadWebServerConfig,
  type WebServerConfig,
} from "@provena/config/web-server";
import { redirect } from "next/navigation";

import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

const flowIdPattern = /^[A-Za-z0-9_-]{8,64}$/u;
const codeChallengePattern = /^[A-Za-z0-9_-]{43,128}$/u;
const authorizeQueryKeys = new Set([
  "code_challenge",
  "code_challenge_method",
  "provider",
  "redirect_to",
  "scopes",
]);

type AbsoluteHttpUrl = `http://${string}` | `https://${string}`;

function hasOneValue(
  searchParams: URLSearchParams,
  name: string,
  value: string,
): boolean {
  const values = searchParams.getAll(name);
  return values.length === 1 && values[0] === value;
}

function isExpectedGoogleAuthorizationUrl(
  value: unknown,
  flowId: unknown,
  config: Pick<WebServerConfig, "appOrigin" | "supabaseUrl">,
): value is AbsoluteHttpUrl {
  if (
    typeof value !== "string" ||
    typeof flowId !== "string" ||
    !flowIdPattern.test(flowId)
  ) {
    return false;
  }

  try {
    const authorizationUrl = new URL(value);
    const supabaseUrl = new URL(config.supabaseUrl);
    if (
      authorizationUrl.origin !== supabaseUrl.origin ||
      authorizationUrl.pathname !== "/auth/v1/authorize" ||
      authorizationUrl.username !== "" ||
      authorizationUrl.password !== "" ||
      authorizationUrl.hash !== ""
    ) {
      return false;
    }

    for (const key of authorizationUrl.searchParams.keys()) {
      if (!authorizeQueryKeys.has(key)) return false;
    }
    if (
      !hasOneValue(authorizationUrl.searchParams, "provider", "google") ||
      !hasOneValue(
        authorizationUrl.searchParams,
        "code_challenge_method",
        "s256",
      )
    ) {
      return false;
    }
    if (
      !hasOneValue(
        authorizationUrl.searchParams,
        "scopes",
        "openid email profile",
      )
    ) {
      return false;
    }
    const challenges = authorizationUrl.searchParams.getAll("code_challenge");
    if (
      challenges.length !== 1 ||
      !codeChallengePattern.test(challenges[0] ?? "")
    ) {
      return false;
    }

    const redirectValues = authorizationUrl.searchParams.getAll("redirect_to");
    if (redirectValues.length !== 1) return false;
    const callbackUrl = new URL(redirectValues[0] ?? "");
    if (
      callbackUrl.origin !== config.appOrigin ||
      callbackUrl.pathname !== "/auth/callback" ||
      callbackUrl.hash !== "" ||
      !hasOneValue(callbackUrl.searchParams, "sb_flow_id", flowId)
    ) {
      return false;
    }
    return Array.from(callbackUrl.searchParams.keys()).every(
      (key) => key === "sb_flow_id",
    );
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<never> {
  let authorizationUrl: AbsoluteHttpUrl | undefined;
  try {
    const config = loadWebServerConfig();
    const { supabase } = await createWritableSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${config.appOrigin}/auth/callback`,
        scopes: "openid email profile",
        skipBrowserRedirect: true,
      },
    });
    if (
      error === null &&
      isExpectedGoogleAuthorizationUrl(data.url, data.flowId, config)
    ) {
      authorizationUrl = data.url;
    }
  } catch {
    // Authentication failures return to the fixed public entry state.
  }

  if (authorizationUrl !== undefined) redirect(authorizationUrl);
  redirect("/login");
}

export async function signOut(): Promise<never> {
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Sign-out is idempotent even when the local session is already absent.
  }

  redirect("/login");
}
