import {
  authorizeActiveMember,
  bindFirstLoginMember,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { NextResponse } from "next/server";
import { z } from "zod";

import { parseVerifiedGoogleUser } from "@/lib/auth/google-identity";
import { exchangeCodeForProviderlessSession } from "@/lib/auth/providerless-session";
import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const callbackQuerySchema = z
  .object({
    code: z.uuid(),
    sb_flow_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/u),
  })
  .strict();

type CallbackQuery = z.infer<typeof callbackQuerySchema>;

const callbackQueryKeys = new Set(["code", "sb_flow_id"]);
const authResponseHeaders = Object.freeze({
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
});

function parseCallbackQuery(url: URL): CallbackQuery | null {
  for (const key of url.searchParams.keys()) {
    if (
      !callbackQueryKeys.has(key) ||
      url.searchParams.getAll(key).length !== 1
    ) {
      return null;
    }
  }

  const result = callbackQuerySchema.safeParse(
    Object.fromEntries(url.searchParams.entries()),
  );
  return result.success ? result.data : null;
}

function fixedRedirect(
  path: "/dashboard" | "/not-authorized",
  appOrigin: string,
  responseHeaders?: Headers,
): NextResponse {
  const response = NextResponse.redirect(new URL(path, appOrigin), 303);
  for (const [name, value] of Object.entries(authResponseHeaders)) {
    response.headers.set(name, value);
  }
  responseHeaders?.forEach((value, name) => {
    response.headers.set(name, value);
  });
  return response;
}

async function bindAndRecheckMember(
  identity: NonNullable<ReturnType<typeof parseVerifiedGoogleUser>>,
  databaseUrl: string,
): Promise<boolean> {
  const database = createDatabase(databaseUrl, {
    runtime: "web",
  });
  try {
    const bound = await bindFirstLoginMember(database, identity);
    if (!bound.ok) return false;
    const current = await authorizeActiveMember(database, {
      authUserId: identity.authUserId,
      email: identity.email,
    });
    return current.ok;
  } finally {
    await database.close();
  }
}

async function localSignOutDenial(
  appOrigin: string,
  context?: Awaited<
    ReturnType<typeof createWritableSupabaseServerClient>
  > | null,
): Promise<NextResponse> {
  if (context === null) return fixedRedirect("/not-authorized", appOrigin);
  let authContext = context;
  if (authContext === undefined) {
    try {
      authContext = await createWritableSupabaseServerClient();
    } catch {
      return fixedRedirect("/not-authorized", appOrigin);
    }
  }

  let signedOut = false;
  try {
    const result = await authContext.supabase.auth.signOut({ scope: "local" });
    signedOut = result.error === null;
  } catch {
    // Denial remains fixed even when the invalid local session is absent.
  }
  if (signedOut) {
    try {
      authContext.commitCookies();
    } catch {
      authContext.discardCookies();
    }
  } else {
    // Never publish an intermediate OAuth exchange when local removal failed.
    authContext.discardCookies();
  }
  return fixedRedirect(
    "/not-authorized",
    appOrigin,
    authContext.responseHeaders,
  );
}

export async function GET(request: Request): Promise<NextResponse> {
  const config = loadWebServerConfig();
  const query = parseCallbackQuery(new URL(request.url));
  if (query === null) return localSignOutDenial(config.appOrigin);

  let authContext:
    Awaited<ReturnType<typeof createWritableSupabaseServerClient>> | undefined;
  try {
    authContext = await createWritableSupabaseServerClient({
      deferCookieWrites: true,
    });
    const user = await exchangeCodeForProviderlessSession(
      authContext.supabase.auth,
      query.code,
      query.sb_flow_id,
    );
    const identity = parseVerifiedGoogleUser(user);
    if (
      identity === null ||
      !(await bindAndRecheckMember(identity, config.databaseUrl))
    ) {
      throw new Error("Member access denied.");
    }

    authContext.commitCookies();
    return fixedRedirect(
      "/dashboard",
      config.appOrigin,
      authContext.responseHeaders,
    );
  } catch {
    return localSignOutDenial(config.appOrigin, authContext ?? null);
  }
}
