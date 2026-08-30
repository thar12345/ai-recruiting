import type { CookieOptions } from "@supabase/ssr";

/** Keep Auth cookie security attributes identical across server and proxy writes. */
export function authCookieOptions(secure: boolean): CookieOptions {
  return Object.freeze({
    httpOnly: true,
    path: "/",
    sameSite: "lax" as const,
    secure,
  });
}
