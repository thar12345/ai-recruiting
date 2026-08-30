import type { GoTrueClient, User } from "@supabase/supabase-js";

type CodeExchangeAuth = Pick<
  GoTrueClient,
  "exchangeCodeForSession" | "setSession"
>;

/** Replace the OAuth result with a Supabase-only session before cookies commit. */
export async function exchangeCodeForProviderlessSession(
  auth: CodeExchangeAuth,
  code: string,
  flowId: string,
): Promise<User> {
  const exchange = await auth.exchangeCodeForSession(code, { flowId });
  if (exchange.error !== null || exchange.data.session === null) {
    throw new Error("Auth exchange failed.");
  }

  const persisted = await auth.setSession({
    access_token: exchange.data.session.access_token,
    refresh_token: exchange.data.session.refresh_token,
  });
  if (
    persisted.error !== null ||
    persisted.data.user === null ||
    persisted.data.session == null ||
    persisted.data.session.provider_token != null ||
    persisted.data.session.provider_refresh_token != null
  ) {
    throw new Error("Auth user verification failed.");
  }

  return persisted.data.user;
}
