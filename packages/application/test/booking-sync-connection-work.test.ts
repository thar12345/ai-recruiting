import { describe, expect, it, vi } from "vitest";

import { processBookingConnectionWork } from "../src/booking-sync/connection-work.ts";
import type {
  BookingConnectionSettlement,
  BookingConnectionWorkClaim,
  BookingProviderAdapter,
  BookingProviderRuntimes,
} from "../src/booking-sync/ports.ts";
import {
  adapter,
  claimToken,
  connectionId,
  leaseStore,
  leaseToken,
  now,
  publicId,
  runtime,
} from "./booking-sync-fixtures.ts";

const callbackUrl = `https://w.example/api/webhooks/calcom/${publicId}`;

function claim(
  overrides: Partial<BookingConnectionWorkClaim> = {},
): BookingConnectionWorkClaim {
  return {
    connectionId,
    publicId,
    provider: "calcom",
    operation: "setup",
    authKind: "api_key",
    attempt: 1,
    credentialEnvelope: "enc:api_key:cal_live_key",
    verifierEnvelope: null,
    accessTokenEnvelope: null,
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    subscriptionId: null,
    subscriptionCreator: null,
    subscriptionResourceId: null,
    ...overrides,
  };
}

function run(
  work: BookingConnectionWorkClaim | null,
  port: BookingProviderAdapter = adapter(),
  options: Readonly<{
    providers?: BookingProviderRuntimes;
    lease?: ReturnType<typeof leaseStore>;
  }> = {},
) {
  const settle = vi.fn().mockResolvedValue("settled");
  const store = {
    ...(options.lease ?? leaseStore()),
    claimBookingConnectionWork: vi.fn().mockResolvedValue(work),
    settleBookingConnectionWork: settle,
  };
  const result = processBookingConnectionWork(
    {
      store,
      providers: options.providers ?? { calcom: runtime(port) },
      newClaimToken: () => claimToken,
      newLeaseToken: () => leaseToken,
      newWebhookSecret: () => "generated-secret",
      now: () => now,
    },
    connectionId,
  );
  return { result, settle, store };
}

const settledWith = (settle: ReturnType<typeof vi.fn>) =>
  settle.mock.calls[0]?.[2] as BookingConnectionSettlement;

describe("booking connection work", () => {
  it("is idle when nothing is due", async () => {
    const { result, settle, store } = run(null);
    await expect(result).resolves.toEqual({
      outcome: "idle",
      provider: null,
      connectionId: null,
      errorCode: null,
    });
    expect(store.claimBookingConnectionWork).toHaveBeenCalledWith(
      "calcom",
      connectionId,
      claimToken,
    );
    expect(settle).not.toHaveBeenCalled();
  });

  it("claims only work of providers this worker can reach", async () => {
    const { result, store } = run(claim(), adapter(), { providers: {} });
    await expect(result).resolves.toMatchObject({ outcome: "idle" });
    expect(store.claimBookingConnectionWork).not.toHaveBeenCalled();
  });

  it("dispatches each claim to its provider's adapter", async () => {
    const calcom = adapter();
    const calendly = adapter({ provider: "calendly" });
    const store = {
      ...leaseStore(),
      claimBookingConnectionWork: vi
        .fn()
        .mockImplementation((provider: string) =>
          Promise.resolve(
            provider === "calendly"
              ? claim({
                  provider: "calendly",
                  authKind: "oauth",
                  credentialEnvelope: "enc:authorization_code:code",
                })
              : null,
          ),
        ),
      settleBookingConnectionWork: vi.fn().mockResolvedValue("settled"),
    };
    const result = await processBookingConnectionWork(
      {
        store,
        providers: {
          calcom: runtime(calcom),
          calendly: { ...runtime(calendly), webhookUrl: () => "https://c" },
        },
        newClaimToken: () => claimToken,
        newLeaseToken: () => leaseToken,
        newWebhookSecret: () => "generated-secret",
        now: () => now,
      },
      null,
    );
    expect(result).toMatchObject({
      outcome: "connected",
      provider: "calendly",
    });
    expect(calcom.obtainTokens).not.toHaveBeenCalled();
    expect(calendly.obtainTokens).toHaveBeenCalledWith({
      kind: "authorization_code",
      code: "code",
      verifier: null,
    });
  });

  it("stores the connected user's own scheduling page the profile names", async () => {
    const port = adapter({
      provider: "calendly",
      readProfile: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          id: "https://api.calendly.com/users/U1",
          email: "lee@example.com",
          organizationId: "https://api.calendly.com/organizations/O1",
          schedulingUrl: "https://calendly.com/lee",
        },
      }),
    });
    const { result, settle } = run(
      claim({
        provider: "calendly",
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:code",
      }),
      port,
      { providers: { calendly: runtime(port) } },
    );
    await expect(result).resolves.toMatchObject({ outcome: "connected" });
    expect(settledWith(settle)).toMatchObject({
      outcome: "connected",
      providerUserId: "https://api.calendly.com/users/U1",
      providerSchedulingUrl: "https://calendly.com/lee",
    });
  });

  it("checks a pasted key through the profile, subscribes and stores envelopes", async () => {
    const port = adapter({
      obtainTokens: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          accessToken: "cal_live_key",
          refreshToken: null,
          expiresAt: null,
        },
      }),
    });
    const { result, settle } = run(claim(), port);
    await expect(result).resolves.toMatchObject({
      outcome: "connected",
      provider: "calcom",
    });
    expect(port.obtainTokens).toHaveBeenCalledWith({
      kind: "api_key",
      apiKey: "cal_live_key",
    });
    expect(port.readProfile).toHaveBeenCalledWith("cal_live_key");
    expect(port.createSubscription).toHaveBeenCalledWith("cal_live_key", {
      authKind: "api_key",
      callbackUrl,
      secret: "generated-secret",
      profile: { id: "9", email: "lee@example.com" },
    });
    expect(settledWith(settle)).toEqual({
      outcome: "connected",
      accessTokenEnvelope: "enc:access_token:cal_live_key",
      refreshTokenEnvelope: null,
      accessTokenExpiresAt: null,
      providerUserId: "9",
      providerEmail: "lee@example.com",
      providerSchedulingUrl: null,
      subscriptionId: "new",
      webhookSecretEnvelope: "enc:webhook_secret:generated-secret",
      subscriptionCreator: null,
      subscriptionResourceId: null,
      subscriptionExpiresAt: null,
      syncToken: null,
    });
  });

  it("exchanges an OAuth code once and never retries it", async () => {
    const rejected = adapter({
      obtainTokens: vi
        .fn()
        .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
    });
    const { result, settle } = run(
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:code",
        verifierEnvelope: "enc:pkce_verifier:verifier",
      }),
      rejected,
    );
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_oauth_rejected",
    });
    expect(rejected.obtainTokens).toHaveBeenCalledWith({
      kind: "authorization_code",
      code: "code",
      verifier: "verifier",
    });
    expect(settledWith(settle)).toMatchObject({
      retryable: false,
      credentialConsumed: true,
    });

    const failing = adapter({
      obtainTokens: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calcom_unavailable",
        retryable: true,
      }),
    });
    const again = run(
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:c",
      }),
      failing,
    );
    await expect(again.result).resolves.toMatchObject({ outcome: "failed" });
    expect(settledWith(again.settle)).toMatchObject({
      errorCode: "calcom_unavailable",
      retryable: false,
      credentialConsumed: true,
    });
  });

  it("names the refused call and status in the error code", async () => {
    const profile = run(
      claim(),
      adapter({
        readProfile: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 403 }),
      }),
    );
    await expect(profile.result).resolves.toMatchObject({
      errorCode: "calcom_credential_rejected_profile_403",
    });
    expect(settledWith(profile.settle)).toMatchObject({ revoked: false });

    const subscription = run(
      claim(),
      adapter({
        createSubscription: vi.fn().mockResolvedValue({
          outcome: "unauthorized",
          status: 401,
          step: "webhook_list",
        }),
      }),
    );
    await expect(subscription.result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_rejected_webhook_list_401",
    });
    expect(settledWith(subscription.settle)).toMatchObject({ revoked: true });
  });

  it("fails closed on a missing or unreadable credential", async () => {
    await expect(
      run(claim({ credentialEnvelope: null })).result,
    ).resolves.toMatchObject({ errorCode: "calcom_credential_missing" });
    await expect(
      run(claim({ credentialEnvelope: "plain" })).result,
    ).resolves.toMatchObject({ errorCode: "calcom_credential_unreadable" });
  });

  it("settles a thrown provider call as retryable only for a key", async () => {
    const throwing = adapter({
      readProfile: vi.fn().mockRejectedValue(new Error("socket")),
    });
    const key = run(claim(), throwing);
    await expect(key.result).resolves.toMatchObject({
      outcome: "retry",
      errorCode: "calcom_call_failed",
    });
    const oauth = run(
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:c",
      }),
      throwing,
    );
    await expect(oauth.result).resolves.toMatchObject({ outcome: "failed" });
  });

  describe("teardown", () => {
    const teardown = (overrides: Partial<BookingConnectionWorkClaim> = {}) =>
      claim({
        operation: "teardown",
        authKind: "oauth",
        credentialEnvelope: null,
        accessTokenEnvelope: "enc:access_token:at",
        refreshTokenEnvelope: "enc:refresh_token:rt",
        accessTokenExpiresAt: "2026-11-25T01:00:00Z",
        subscriptionId: "hook-1",
        ...overrides,
      });

    it("removes the stored subscription", async () => {
      const port = adapter();
      const { result, store } = run(teardown(), port);
      await expect(result).resolves.toMatchObject({ outcome: "torn_down" });
      expect(port.deleteSubscription).toHaveBeenCalledWith("at", {
        authKind: "oauth",
        callbackUrl,
        id: "hook-1",
        creator: null,
        resourceId: null,
      });
      expect(store.takeBookingTokenLease).not.toHaveBeenCalled();
    });

    it("refreshes an expired token under the lease and stores it", async () => {
      const port = adapter();
      const { result, store } = run(
        teardown({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }),
        port,
      );
      await expect(result).resolves.toMatchObject({ outcome: "torn_down" });
      expect(store.takeBookingTokenLease).toHaveBeenCalled();
      expect(store.storeBookingTokens).toHaveBeenCalled();
      expect(store.releaseBookingTokenLease).toHaveBeenCalled();
      expect(port.deleteSubscription).toHaveBeenCalledWith(
        "fresh",
        expect.objectContaining({ id: "hook-1" }),
      );
    });

    it("retries later while another run holds the lease", async () => {
      const lease = leaseStore({
        takeBookingTokenLease: vi.fn().mockResolvedValue({ outcome: "busy" }),
      });
      const port = adapter();
      const { result } = run(
        teardown({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }),
        port,
        { lease },
      );
      await expect(result).resolves.toMatchObject({
        outcome: "retry",
        errorCode: "calcom_token_lease_busy",
      });
      expect(port.refreshTokens).not.toHaveBeenCalled();
      expect(port.deleteSubscription).not.toHaveBeenCalled();
    });

    it("counts a credential the provider rejects as torn down", async () => {
      const refused = adapter({
        refreshTokens: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      });
      await expect(
        run(teardown({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }), refused)
          .result,
      ).resolves.toMatchObject({ outcome: "torn_down" });
      const deleteRefused = adapter({
        deleteSubscription: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      });
      await expect(
        run(teardown(), deleteRefused).result,
      ).resolves.toMatchObject({ outcome: "torn_down" });
    });

    it("retries a failed delete and fails closed without a token", async () => {
      const failing = adapter({
        deleteSubscription: vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calcom_unavailable",
          retryable: true,
        }),
      });
      await expect(run(teardown(), failing).result).resolves.toMatchObject({
        outcome: "retry",
        errorCode: "calcom_unavailable",
      });
      await expect(
        run(teardown({ accessTokenEnvelope: null })).result,
      ).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calcom_token_missing",
      });
    });

    const revoking = (
      revokeTokens: BookingProviderAdapter["revokeTokens"] = vi
        .fn()
        .mockResolvedValue({ outcome: "ok", value: null }),
      overrides: Partial<BookingProviderAdapter> = {},
    ) => adapter({ revokeTokens, ...overrides });

    it("revokes both tokens once the subscription is removed", async () => {
      const port = revoking();
      await expect(run(teardown(), port).result).resolves.toMatchObject({
        outcome: "torn_down",
      });
      expect(port.revokeTokens).toHaveBeenCalledWith({
        accessToken: "at",
        refreshToken: "rt",
      });
      const deleteOrder = vi.mocked(port.deleteSubscription).mock
        .invocationCallOrder[0]!;
      const revokeOrder = vi.mocked(port.revokeTokens!).mock
        .invocationCallOrder[0]!;
      expect(deleteOrder).toBeLessThan(revokeOrder);
    });

    it("revokes the refresh token a refresh just rotated, not the spent one", async () => {
      const port = revoking();
      await expect(
        run(teardown({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }), port)
          .result,
      ).resolves.toMatchObject({ outcome: "torn_down" });
      expect(port.revokeTokens).toHaveBeenCalledWith({
        accessToken: "fresh",
        refreshToken: "rt2",
      });
    });

    it("revokes only the access token when there is no refresh token", async () => {
      const port = revoking();
      await expect(
        run(teardown({ refreshTokenEnvelope: null }), port).result,
      ).resolves.toMatchObject({ outcome: "torn_down" });
      expect(port.revokeTokens).toHaveBeenCalledWith({
        accessToken: "at",
        refreshToken: null,
      });
    });

    it("retries a failed revoke and counts a refused token as revoked", async () => {
      const failing = revoking(
        vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calendly_unavailable",
          retryable: true,
        }),
      );
      const { result, settle } = run(teardown(), failing);
      await expect(result).resolves.toMatchObject({
        outcome: "retry",
        errorCode: "calendly_unavailable",
      });
      expect(settledWith(settle)).toEqual({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
        revoked: false,
        credentialConsumed: false,
      });
      const refused = revoking(
        vi.fn().mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      );
      await expect(run(teardown(), refused).result).resolves.toMatchObject({
        outcome: "torn_down",
      });
    });

    it("settles a revoke a retry cannot change as a failure it does not retry", async () => {
      const refused = revoking(
        vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calendly_revoke_refused",
          retryable: false,
        }),
      );
      const { result, settle } = run(teardown(), refused);
      await expect(result).resolves.toEqual({
        outcome: "failed",
        provider: "calcom",
        connectionId,
        errorCode: "calendly_revoke_refused",
      });
      expect(settledWith(settle)).toEqual({
        outcome: "failed",
        errorCode: "calendly_revoke_refused",
        retryable: false,
        revoked: false,
        credentialConsumed: false,
      });
    });

    it("does not revoke when the subscription delete fails", async () => {
      const port = revoking(undefined, {
        deleteSubscription: vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calendly_unavailable",
          retryable: true,
        }),
      });
      await expect(run(teardown(), port).result).resolves.toMatchObject({
        outcome: "retry",
      });
      expect(port.revokeTokens).not.toHaveBeenCalled();
    });

    it("fails closed on an unreadable refresh token before any provider call", async () => {
      const port = revoking();
      await expect(
        run(teardown({ refreshTokenEnvelope: "garbage" }), port).result,
      ).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calcom_token_unreadable",
      });
      expect(port.deleteSubscription).not.toHaveBeenCalled();
      expect(port.revokeTokens).not.toHaveBeenCalled();
    });
  });

  describe("a provider that removes the old subscription first", () => {
    const oauthClaim = (overrides: Partial<BookingConnectionWorkClaim> = {}) =>
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:code",
        verifierEnvelope: "enc:pkce_verifier:verifier",
        ...overrides,
      });
    const removing = (overrides: Partial<BookingProviderAdapter> = {}) =>
      adapter({ setupRemovesSubscription: true, ...overrides });
    const createFails = {
      createSubscription: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
      }),
    };
    const createFailsAfterDelete = {
      createSubscription: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
        subscriptionRemoved: true,
      }),
    };

    it("leaves a setup that failed at the subscription before any delete alone", async () => {
      const { settle } = run(oauthClaim(), removing(createFails));
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).toEqual({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
        revoked: false,
        credentialConsumed: true,
      });
    });

    it("marks a setup that failed after deleting the old subscription as at risk", async () => {
      const { result, settle } = run(
        oauthClaim(),
        removing(createFailsAfterDelete),
      );
      await expect(result).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_unavailable",
      });
      expect(settledWith(settle)).toEqual({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
        revoked: false,
        credentialConsumed: true,
        subscriptionAtRisk: true,
      });
    });

    it("marks a subscription returned without its creator as at risk, whether or not its cleanup worked", async () => {
      const port = removing({
        createSubscription: vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calendly_subscription_creator_missing",
          retryable: false,
          subscriptionRemoved: true,
        }),
      });
      const { settle } = run(oauthClaim(), port);
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).toMatchObject({
        errorCode: "calendly_subscription_creator_missing",
        subscriptionAtRisk: true,
      });
    });

    it("marks a setup that threw at the subscription as at risk", async () => {
      const port = removing({
        createSubscription: vi.fn().mockRejectedValue(new Error("network")),
      });
      const { settle } = run(oauthClaim(), port);
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).toMatchObject({
        errorCode: "calcom_call_failed",
        subscriptionAtRisk: true,
      });
    });

    it("marks a retried OAuth setup as at risk wherever it fails", async () => {
      const port = removing({
        obtainTokens: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      });
      const { settle } = run(oauthClaim({ attempt: 2 }), port);
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).toMatchObject({
        errorCode: "calcom_oauth_rejected",
        subscriptionAtRisk: true,
      });
    });

    it("leaves a first attempt that failed before the subscription alone", async () => {
      const port = removing({
        readProfile: vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calendly_scope_missing",
          retryable: false,
        }),
      });
      const { settle } = run(oauthClaim(), port);
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).not.toHaveProperty("subscriptionAtRisk");
      expect(port.createSubscription).not.toHaveBeenCalled();
    });

    it("leaves a provider that adds beside the old subscription alone", async () => {
      const { settle } = run(
        oauthClaim({ attempt: 2 }),
        adapter(createFailsAfterDelete),
      );
      await vi.waitFor(() => expect(settle).toHaveBeenCalled());
      expect(settledWith(settle)).not.toHaveProperty("subscriptionAtRisk");
    });
  });

  it("reports a lost claim", async () => {
    const { result, settle } = run(claim());
    settle.mockResolvedValueOnce("claim_lost");
    await expect(result).resolves.toMatchObject({ outcome: "claim_lost" });
  });
});
