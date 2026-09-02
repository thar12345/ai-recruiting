import "server-only";

import {
  loadWebServerConfig,
  type WebServerConfig,
} from "@provena/config/web-server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

import { authCookieOptions } from "@/lib/supabase/auth-cookie-options";

const authOptions = Object.freeze({
  experimental: Object.freeze({
    appendPkceFlowIdToRedirects: true,
  }),
});

type WritableClientOptions = Readonly<{
  deferCookieWrites?: boolean;
}>;

type CookieWrite = Readonly<{
  name: string;
  options: CookieOptions;
  value: string;
}>;

function clientOptions(
  config: WebServerConfig,
  cookieMethods: Parameters<typeof createServerClient>[2]["cookies"],
) {
  return {
    auth: authOptions,
    cookieOptions: authCookieOptions(
      new URL(config.appOrigin).protocol === "https:",
    ),
    cookies: cookieMethods,
  };
}

/** Create a request-scoped, read-only SSR client for Server Components. */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const config = loadWebServerConfig();
  return createServerClient(
    config.supabaseUrl,
    config.supabasePublishableKey,
    clientOptions(config, {
      getAll: () => cookieStore.getAll(),
    }),
  );
}

/** Create a request-scoped SSR client for a Server Action or Route Handler. */
export async function createWritableSupabaseServerClient(
  options: WritableClientOptions = {},
) {
  const cookieStore = await cookies();
  const config = loadWebServerConfig();
  const pendingCookies = new Map<string, CookieWrite>();
  const responseHeaders = new Headers();
  const writeCookie = (cookie: CookieWrite) => {
    if (options.deferCookieWrites === true) {
      pendingCookies.set(cookie.name, cookie);
      return;
    }
    cookieStore.set(cookie.name, cookie.value, cookie.options);
  };
  const supabase = createServerClient(
    config.supabaseUrl,
    config.supabasePublishableKey,
    clientOptions(config, {
      getAll: () => {
        const current = new Map(
          cookieStore.getAll().map((cookie) => [cookie.name, cookie] as const),
        );
        for (const cookie of pendingCookies.values()) {
          current.set(cookie.name, {
            name: cookie.name,
            value: cookie.value,
          });
        }
        return Array.from(current.values());
      },
      setAll: (cookiesToSet, headersToSet) => {
        for (const cookie of cookiesToSet) {
          writeCookie(cookie);
        }
        for (const [name, value] of Object.entries(headersToSet)) {
          responseHeaders.set(name, value);
        }
      },
    }),
  );

  return Object.freeze({
    commitCookies() {
      for (const cookie of pendingCookies.values()) {
        cookieStore.set(cookie.name, cookie.value, cookie.options);
      }
      pendingCookies.clear();
    },
    discardCookies() {
      pendingCookies.clear();
    },
    responseHeaders,
    supabase,
  });
}
