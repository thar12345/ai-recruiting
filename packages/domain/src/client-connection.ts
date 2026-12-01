/**
 * What a Member is told about a client's connection, from what Provena can
 * observe. Provena cannot see the client remove the connector in their
 * assistant: the calls simply stop. So a connection is `inactive` only when a
 * revocation reached us, a Member disconnected it, or its refresh token
 * expired, and `quiet` is a reading of how long it has been silent. Nothing
 * here is stored; the caller derives it at read time from what the database
 * returns and a clock.
 */

/** Silence that counts as quiet while a request for the client's context is open. */
export const clientConnectionQuietWithOpenRequestMilliseconds =
  48 * 60 * 60 * 1000;

/** Silence that counts as quiet whether or not a request is open. */
export const clientConnectionQuietMilliseconds = 14 * 24 * 60 * 60 * 1000;

/**
 * Why a stored connection ended. The database checks the same five values, so
 * a change here needs a migration. `refresh_token_expired` is reserved for a
 * later change that persists the expiry; nothing writes it today.
 */
export const clientConnectionStoredEndReasons = Object.freeze([
  "member_disconnect",
  "client_revocation",
  "authorization_code_reuse",
  "refresh_token_reuse",
  "refresh_token_expired",
] as const);

export type ClientConnectionStoredEndReason =
  (typeof clientConnectionStoredEndReasons)[number];

export function isClientConnectionStoredEndReason(
  value: unknown,
): value is ClientConnectionStoredEndReason {
  return (
    typeof value === "string" &&
    (clientConnectionStoredEndReasons as readonly string[]).includes(value)
  );
}

/**
 * Why a Member disconnects a connection. A closed list, so no free text ever
 * reaches an audit row. The database checks the same six values.
 */
export const clientConnectionDisconnectReasons = Object.freeze([
  "client_request",
  "person_left",
  "wrong_person",
  "security_concern",
  "engagement_ended",
  "other",
] as const);

export type ClientConnectionDisconnectReason =
  (typeof clientConnectionDisconnectReasons)[number];

export function isClientConnectionDisconnectReason(
  value: unknown,
): value is ClientConnectionDisconnectReason {
  return (
    typeof value === "string" &&
    (clientConnectionDisconnectReasons as readonly string[]).includes(value)
  );
}

export type ClientConnectionFacts =
  | Readonly<{
      status: "active";
      connectedAt: Date;
      lastSeenAt: Date | null;
      /** Expiry of the newest refresh token of a live grant, if one was issued. */
      refreshExpiresAt: Date | null;
      /** Expiry of an authorization code nobody has exchanged yet, if one is live. */
      pendingCodeExpiresAt: Date | null;
      /** Whether a request for this client's context is open. */
      openRequest: boolean;
    }>
  | Readonly<{
      status: "inactive";
      endedAt: Date;
      endReason: ClientConnectionStoredEndReason;
    }>;

export type ClientConnectionHealth =
  | Readonly<{
      state: "active";
      /** True when the connection has been silent long enough to ask about it. */
      quiet: boolean;
      /** When we last heard from it, or when it connected if we never have. */
      silentSince: Date;
    }>
  | Readonly<{
      state: "inactive";
      endReason: ClientConnectionStoredEndReason | "authorization_expired";
      /** Null only for a code that expired before any expiry was recorded. */
      endedAt: Date | null;
      /**
       * True only when the assistant itself told us it was done. Copy must not
       * claim access was removed in the assistant for any other ending.
       */
      revocationReceived: boolean;
    }>;

/**
 * Derive a connection's health at `now`. A stored `inactive` is final. A stored
 * `active` connection whose refresh token and unexchanged code have both
 * expired can never authenticate again, so it reads as inactive without
 * anything having been written.
 */
export function deriveClientConnectionHealth(
  facts: ClientConnectionFacts,
  now: Date,
): ClientConnectionHealth {
  if (facts.status === "inactive") {
    return {
      state: "inactive",
      endReason: facts.endReason,
      endedAt: facts.endedAt,
      revocationReceived: facts.endReason === "client_revocation",
    };
  }

  const nowMs = now.getTime();
  const refreshLive =
    facts.refreshExpiresAt !== null && facts.refreshExpiresAt.getTime() > nowMs;
  const codeLive =
    facts.pendingCodeExpiresAt !== null &&
    facts.pendingCodeExpiresAt.getTime() > nowMs;
  if (!refreshLive && !codeLive) {
    return facts.refreshExpiresAt !== null
      ? {
          state: "inactive",
          endReason: "refresh_token_expired",
          endedAt: facts.refreshExpiresAt,
          revocationReceived: false,
        }
      : {
          state: "inactive",
          endReason: "authorization_expired",
          endedAt: facts.pendingCodeExpiresAt,
          revocationReceived: false,
        };
  }

  const silentSince = facts.lastSeenAt ?? facts.connectedAt;
  const silentForMs = nowMs - silentSince.getTime();
  return {
    state: "active",
    quiet:
      silentForMs >= clientConnectionQuietMilliseconds ||
      (facts.openRequest &&
        silentForMs >= clientConnectionQuietWithOpenRequestMilliseconds),
    silentSince,
  };
}
