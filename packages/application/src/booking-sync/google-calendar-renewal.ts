import {
  googleCalendarUsableAccessToken,
  type GoogleCalendarSyncProvider,
} from "./google-calendar-sync.ts";
import type {
  BookingProviderResult,
  BookingSecretCipher,
  BookingTokenLeaseStore,
} from "./ports.ts";

/** A live connection whose channel expires within 72 hours, or that holds no
 * channel or no known expiry. `publicId` builds the ping address; the channel
 * to stop comes back from settling its replacement. */
export type GoogleCalendarRenewalClaim = Readonly<{
  connectionId: string;
  publicId: string;
}>;

export type GoogleCalendarChannelSettled =
  | Readonly<{
      outcome: "settled";
      /** The live channel the settled one replaced, to stop now; null when
       * there was none, or its resource id was never known. */
      previousChannelId: string | null;
      previousResourceId: string | null;
    }>
  | Readonly<{
      outcome:
        | "superseded"
        | "claim_lost"
        /** The door refused the channel id, resource id or expiry. */
        | "invalid_request";
    }>;

export interface GoogleCalendarRenewalStore extends BookingTokenLeaseStore {
  claimGoogleCalendarRenewals(
    claimToken: string,
    limit: number,
  ): Promise<readonly GoogleCalendarRenewalClaim[]>;
  /** Stages the new channel id and encrypted channel token beside the live
   * channel before the watch call, because Google's first `sync` ping can
   * arrive before it returns. `invalid_request` means the door refused the
   * channel id or envelope. */
  storeGoogleCalendarChannel(
    connectionId: string,
    claimToken: string,
    channelId: string,
    tokenEnvelope: string,
  ): Promise<"stored" | "unavailable" | "claim_lost" | "invalid_request">;
  /** Swaps the staged channel in as the live one while it is still staged
   * under this claim. */
  settleGoogleCalendarChannel(
    connectionId: string,
    claimToken: string,
    channel: Readonly<{
      channelId: string;
      resourceId: string;
      expiresAt: string;
    }>,
  ): Promise<GoogleCalendarChannelSettled>;
  /** Clears the staged channel after a failed watch and keeps the claim, so a
   * retry can stage again; the live channel is untouched. */
  discardGoogleCalendarChannel(
    connectionId: string,
    claimToken: string,
    channelId: string,
  ): Promise<"discarded" | "claim_lost">;
  /** After a failed watch: marks the subscription lost and the connection
   * degraded when the failure is permanent or the live channel has a day or
   * less left. A successful renewal clears the mark. */
  flagGoogleCalendarChannelAtRisk(
    connectionId: string,
    claimToken: string,
    failure: Readonly<{ permanent: boolean; errorCode: string }>,
  ): Promise<"flagged" | "not_due" | "claim_lost" | "invalid_request">;
}

export interface GoogleCalendarChannelProvider {
  watchCalendar(
    accessToken: string,
    channel: Readonly<{ channelId: string; token: string; address: string }>,
  ): Promise<
    BookingProviderResult<Readonly<{ resourceId: string; expiresAt: Date }>>
  >;
  stopChannel(
    accessToken: string,
    channel: Readonly<{ channelId: string; resourceId: string }>,
  ): Promise<BookingProviderResult<null>>;
}

export type GoogleCalendarRenewalDependencies = Readonly<{
  store: GoogleCalendarRenewalStore;
  provider: GoogleCalendarChannelProvider &
    Pick<GoogleCalendarSyncProvider, "refreshTokens">;
  cipher: BookingSecretCipher;
  webhookUrl: (publicId: string) => string;
  newChannelId: () => string;
  newChannelToken: () => string;
  newLeaseToken: () => string;
  now: () => Date;
}>;

/** Identifiers and codes only. */
export type GoogleCalendarRenewalResult = Readonly<{
  outcome:
    | "renewed"
    | "superseded"
    | "claim_lost"
    | "unavailable"
    | "credential_rejected"
    | "failed"
    | "retry";
  connectionId: string;
  errorCode: string | null;
  retryable: boolean;
  /** Why stopping a channel failed; it then lapses on its own. */
  stopErrorCode: string | null;
}>;

/**
 * Opens a new push channel for one connection and then stops the one it
 * replaced. The new channel is staged beside the live one first, and pings on
 * either are accepted until the watch settles, so push never stops for a
 * renewal. A failed watch discards the staged channel and leaves the live one.
 * Two channels for a moment are harmless: a ping only requests a sync. A
 * refused credential does nothing further, and the live channel lapses within
 * seven days; a setup or teardown that holds the connection meanwhile wins,
 * and so does another renewal that took the claim. Either way only the channel
 * this run opened is stopped, never the live one.
 */
export async function renewGoogleCalendarChannel(
  deps: GoogleCalendarRenewalDependencies,
  claim: GoogleCalendarRenewalClaim,
  claimToken: string,
  /** Whether a retryable failure will be retried; only the last attempt
   * surfaces one, so contention a retry absorbs never degrades a connection. */
  lastAttempt: boolean,
): Promise<GoogleCalendarRenewalResult> {
  const done = (
    outcome: GoogleCalendarRenewalResult["outcome"],
    rest: Partial<
      Pick<
        GoogleCalendarRenewalResult,
        "errorCode" | "retryable" | "stopErrorCode"
      >
    > = {},
  ): GoogleCalendarRenewalResult => ({
    outcome,
    connectionId: claim.connectionId,
    errorCode: rest.errorCode ?? null,
    retryable: rest.retryable ?? false,
    stopErrorCode: rest.stopErrorCode ?? null,
  });
  // A refused channel id, envelope, resource id or expiry would be refused
  // again on a retry, so it is a permanent failure. The claim lapses and the
  // next daily renewal claims the connection again.
  const invalidChannel = () =>
    done("failed", {
      errorCode: "google_calendar_channel_invalid",
      retryable: false,
    });
  // Best effort, and only for a failure the next run might not fix in time:
  // the door marks the subscription lost when the failure is permanent or the
  // live channel has a day or less left. A retryable failure waits for the
  // last attempt.
  const flag = async (retryable: boolean, errorCode: string) => {
    if (retryable && !lastAttempt) return;
    await deps.store
      .flagGoogleCalendarChannelAtRisk(claim.connectionId, claimToken, {
        permanent: !retryable,
        errorCode,
      })
      .catch(() => undefined);
  };
  const token = await googleCalendarUsableAccessToken(
    deps,
    claim.connectionId,
    null,
  );
  if (token.outcome === "unavailable") return done("unavailable");
  if (token.outcome === "credential_rejected")
    return done("credential_rejected", {
      errorCode: "google_calendar_credential_rejected",
    });
  if (token.outcome === "retry") {
    await flag(true, token.errorCode);
    return done("retry", { errorCode: token.errorCode, retryable: true });
  }
  if (token.outcome === "failed") {
    await flag(token.retryable, token.errorCode);
    return done("failed", {
      errorCode: token.errorCode,
      retryable: token.retryable,
    });
  }

  const channelId = deps.newChannelId();
  const channelToken = deps.newChannelToken();
  const stored = await deps.store.storeGoogleCalendarChannel(
    claim.connectionId,
    claimToken,
    channelId,
    deps.cipher.encrypt("webhook_secret", channelToken),
  );
  if (stored === "unavailable") return done("unavailable");
  if (stored === "invalid_request") {
    await flag(false, "google_calendar_channel_invalid");
    return invalidChannel();
  }
  if (stored !== "stored") return done("claim_lost");
  const watched = await deps.provider.watchCalendar(token.accessToken, {
    channelId,
    token: channelToken,
    address: deps.webhookUrl(claim.publicId),
  });
  if (watched.outcome !== "ok") {
    // Best effort: a staged channel left behind is replaced by the next
    // renewal's store, and the live channel keeps its pings either way.
    await deps.store
      .discardGoogleCalendarChannel(claim.connectionId, claimToken, channelId)
      .catch(() => undefined);
    // A refused credential is the sync's to revoke; any other refusal that
    // will not pass on a retry, or a channel about to lapse, is surfaced.
    if (watched.outcome === "failed")
      await flag(watched.retryable, watched.errorCode);
    return watched.outcome === "unauthorized"
      ? done("credential_rejected", {
          errorCode: "google_calendar_credential_rejected",
        })
      : done("failed", {
          errorCode: watched.errorCode,
          retryable: watched.retryable,
        });
  }
  const stop = async (
    channel: Readonly<{ channelId: string; resourceId: string }>,
  ): Promise<string | null> => {
    const stopped = await deps.provider.stopChannel(token.accessToken, channel);
    if (stopped.outcome === "ok") return null;
    return stopped.outcome === "unauthorized"
      ? "google_calendar_credential_rejected"
      : stopped.errorCode;
  };
  const watchedChannel = { channelId, resourceId: watched.value.resourceId };
  // The watched channel is stopped only once discarding it proves it never
  // became live: a discard under this claim means no settle took it.
  const abandon = async (): Promise<string | null> =>
    (await deps.store.discardGoogleCalendarChannel(
      claim.connectionId,
      claimToken,
      channelId,
    )) === "discarded"
      ? stop(watchedChannel)
      : null;
  let settled: GoogleCalendarChannelSettled;
  try {
    settled = await deps.store.settleGoogleCalendarChannel(
      claim.connectionId,
      claimToken,
      {
        channelId,
        resourceId: watched.value.resourceId,
        expiresAt: watched.value.expiresAt.toISOString(),
      },
    );
  } catch (error) {
    // A settle that may have committed releases the claim, so the discard
    // reports claim_lost and the channel is left live.
    await abandon().catch(() => null);
    throw error;
  }
  if (settled.outcome === "invalid_request") {
    const stopErrorCode = await abandon().catch(
      () => "google_calendar_channel_discard_failed",
    );
    await flag(false, "google_calendar_channel_invalid");
    return { ...invalidChannel(), stopErrorCode };
  }
  // A setup or teardown, or another renewal, now owns the connection's
  // channels; the one this run opened is its own to stop, and the live one is
  // left to whoever holds the connection.
  if (settled.outcome !== "settled")
    return done(settled.outcome, {
      stopErrorCode: await stop(watchedChannel),
    });
  const { previousChannelId, previousResourceId } = settled;
  return done("renewed", {
    stopErrorCode:
      previousChannelId === null || previousResourceId === null
        ? null
        : await stop({
            channelId: previousChannelId,
            resourceId: previousResourceId,
          }),
  });
}
