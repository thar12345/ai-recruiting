import { describe, expect, it, vi } from "vitest";

import {
  processCalcomConnectionWork,
  type CalcomApiPort,
  type CalcomConnectionSettlement,
  type CalcomConnectionWorkClaim,
  type CalcomSecretCipher,
} from "../src/calcom-connection.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const publicId = "10000000-0000-4000-8000-000000000002";
const claimToken = "10000000-0000-4000-8000-000000000003";

const cipher: CalcomSecretCipher = {
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

function claim(
  overrides: Partial<CalcomConnectionWorkClaim> = {},
): CalcomConnectionWorkClaim {
  return {
    connectionId,
    publicId,
    operation: "setup",
    authKind: "api_key",
    attempt: 1,
    credentialEnvelope: "enc:api_key:cal_live_key",
    verifierEnvelope: null,
    accessTokenEnvelope: null,
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    webhookId: null,
    ...overrides,
  };
}

function api(overrides: Partial<CalcomApiPort> = {}): CalcomApiPort {
  return {
    exchangeAuthorizationCode: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: {
        accessToken: "at",
        refreshToken: "rt",
        expiresAt: new Date("2026-11-25T01:00:00Z"),
      },
    }),
    refreshAccessToken: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { accessToken: "fresh", refreshToken: "rt", expiresAt: null },
    }),
    getProfile: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { id: 9, email: "lee@example.com" },
    }),
    listWebhooks: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: [
        {
          id: "old",
          subscriberUrl: `https://w.example/api/webhooks/calcom/${publicId}`,
        },
        { id: "theirs", subscriberUrl: "https://elsewhere.example/hook" },
      ],
    }),
    createWebhook: vi
      .fn()
      .mockResolvedValue({ outcome: "ok", value: { id: "new" } }),
    deleteWebhook: vi.fn().mockResolvedValue({ outcome: "ok", value: null }),
    listBookings: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { bookings: [], hasMore: false },
    }),
    ...overrides,
  };
}

function run(work: CalcomConnectionWorkClaim | null, port: CalcomApiPort) {
  const settle = vi.fn().mockResolvedValue("settled");
  const store = {
    claimCalcomConnectionWork: vi.fn().mockResolvedValue(work),
    settleCalcomConnectionWork: settle,
  };
  const result = processCalcomConnectionWork(
    {
      store,
      api: port,
      cipher,
      webhookUrl: (id) => `https://w.example/api/webhooks/calcom/${id}`,
      newClaimToken: () => claimToken,
      newWebhookSecret: () => "generated-secret",
      now: () => new Date("2026-11-25T00:00:00Z"),
    },
    connectionId,
  );
  return { result, settle, store };
}

const settledWith = (settle: ReturnType<typeof vi.fn>) =>
  settle.mock.calls[0]?.[2] as CalcomConnectionSettlement;

describe("cal.com connection work", () => {
  it("is idle when nothing is due", async () => {
    const { result, settle } = run(null, api());
    await expect(result).resolves.toEqual({
      outcome: "idle",
      connectionId: null,
      errorCode: null,
    });
    expect(settle).not.toHaveBeenCalled();
  });

  it("validates an API key, replaces only Provena's webhook and stores envelopes", async () => {
    const port = api();
    const { result, settle } = run(claim(), port);
    await expect(result).resolves.toMatchObject({ outcome: "connected" });
    expect(port.getProfile).toHaveBeenCalledWith("cal_live_key");
    expect(port.deleteWebhook).toHaveBeenCalledTimes(1);
    expect(port.deleteWebhook).toHaveBeenCalledWith("cal_live_key", "old");
    expect(port.createWebhook).toHaveBeenCalledWith("cal_live_key", {
      subscriberUrl: `https://w.example/api/webhooks/calcom/${publicId}`,
      secret: "generated-secret",
    });
    expect(settle).toHaveBeenCalledWith(connectionId, claimToken, {
      outcome: "connected",
      accessTokenEnvelope: "enc:access_token:cal_live_key",
      refreshTokenEnvelope: null,
      accessTokenExpiresAt: null,
      calcomUserId: 9,
      calcomEmail: "lee@example.com",
      webhookId: "new",
      webhookSecretEnvelope: "enc:webhook_secret:generated-secret",
    });
  });

  it("exchanges an OAuth code with its verifier", async () => {
    const port = api();
    const { result, settle } = run(
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:code",
        verifierEnvelope: "enc:pkce_verifier:verifier",
      }),
      port,
    );
    await expect(result).resolves.toMatchObject({ outcome: "connected" });
    expect(port.exchangeAuthorizationCode).toHaveBeenCalledWith(
      "code",
      "verifier",
    );
    expect(port.listWebhooks).not.toHaveBeenCalled();
    expect(port.deleteWebhook).not.toHaveBeenCalled();
    expect(port.createWebhook).toHaveBeenCalledWith("at", {
      subscriberUrl: `https://w.example/api/webhooks/calcom/${publicId}`,
      secret: "generated-secret",
    });
    expect(settledWith(settle)).toMatchObject({
      accessTokenEnvelope: "enc:access_token:at",
      refreshTokenEnvelope: "enc:refresh_token:rt",
      accessTokenExpiresAt: "2026-11-25T01:00:00.000Z",
    });
  });

  it("names the setup call cal.com refused and its status", async () => {
    const { result } = run(
      claim(),
      api({
        createWebhook: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 403 }),
      }),
    );
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_rejected_webhook_create_403",
    });
  });

  it("refuses a rejected API key without retrying it", async () => {
    const { result, settle } = run(
      claim(),
      api({
        getProfile: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      }),
    );
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_rejected_profile_401",
    });
    expect(settledWith(settle)).toEqual({
      outcome: "failed",
      errorCode: "calcom_credential_rejected_profile_401",
      retryable: false,
      revoked: false,
      credentialConsumed: false,
    });
  });

  it("retries an outage for an API key but not after a code exchange", async () => {
    const outage = {
      getProfile: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calcom_unavailable",
        retryable: true,
      }),
    };
    const key = run(claim(), api(outage));
    await expect(key.result).resolves.toMatchObject({ outcome: "retry" });
    const oauth = run(
      claim({
        authKind: "oauth",
        credentialEnvelope: "enc:authorization_code:code",
      }),
      api(outage),
    );
    await expect(oauth.result).resolves.toMatchObject({ outcome: "failed" });
    expect(settledWith(oauth.settle)).toMatchObject({
      credentialConsumed: true,
    });
  });

  it("refuses an unreadable credential without calling cal.com", async () => {
    const port = api();
    const { result } = run(claim({ credentialEnvelope: "enc:other:x" }), port);
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_unreadable",
    });
    expect(port.getProfile).not.toHaveBeenCalled();
  });

  it("settles a thrown provider call as a retryable failure", async () => {
    const { result } = run(
      claim(),
      api({ getProfile: vi.fn().mockRejectedValue(new Error("boom")) }),
    );
    await expect(result).resolves.toMatchObject({
      outcome: "retry",
      errorCode: "calcom_call_failed",
    });
  });

  it("tears down Provena's webhook with the stored token", async () => {
    const port = api();
    const { result, settle } = run(
      claim({
        operation: "teardown",
        credentialEnvelope: null,
        accessTokenEnvelope: "enc:access_token:cal_live_key",
        webhookId: "old",
      }),
      port,
    );
    await expect(result).resolves.toMatchObject({ outcome: "torn_down" });
    expect(port.deleteWebhook).toHaveBeenCalledWith("cal_live_key", "old");
    expect(port.deleteWebhook).toHaveBeenCalledTimes(1);
    expect(settledWith(settle)).toEqual({ outcome: "torn_down" });
  });

  it("refreshes an expired OAuth token before teardown", async () => {
    const port = api();
    await run(
      claim({
        operation: "teardown",
        authKind: "oauth",
        credentialEnvelope: null,
        accessTokenEnvelope: "enc:access_token:stale",
        refreshTokenEnvelope: "enc:refresh_token:rt",
        accessTokenExpiresAt: "2026-11-24T00:00:00.000Z",
        webhookId: "old",
      }),
      port,
    ).result;
    expect(port.refreshAccessToken).toHaveBeenCalledWith("rt");
    expect(port.deleteWebhook).toHaveBeenCalledWith("fresh", "old");
  });

  it("tears down an OAuth webhook by its stored id without listing", async () => {
    const port = api();
    const oauthTeardown = {
      operation: "teardown" as const,
      authKind: "oauth" as const,
      credentialEnvelope: null,
      accessTokenEnvelope: "enc:access_token:at",
      accessTokenExpiresAt: "2026-11-26T00:00:00.000Z",
    };
    const { result } = run(claim({ ...oauthTeardown, webhookId: "new" }), port);
    await expect(result).resolves.toMatchObject({ outcome: "torn_down" });
    expect(port.listWebhooks).not.toHaveBeenCalled();
    expect(port.deleteWebhook).toHaveBeenCalledTimes(1);
    expect(port.deleteWebhook).toHaveBeenCalledWith("at", "new");

    const outage = run(
      claim({ ...oauthTeardown, webhookId: "new" }),
      api({
        deleteWebhook: vi.fn().mockResolvedValue({
          outcome: "failed",
          errorCode: "calcom_unavailable",
          retryable: true,
        }),
      }),
    );
    await expect(outage.result).resolves.toMatchObject({ outcome: "retry" });

    const none = api();
    await expect(
      run(claim({ ...oauthTeardown, webhookId: null }), none).result,
    ).resolves.toMatchObject({ outcome: "torn_down" });
    expect(none.deleteWebhook).not.toHaveBeenCalled();
  });

  it("treats a revoked credential as already torn down", async () => {
    const { result } = run(
      claim({
        operation: "teardown",
        credentialEnvelope: null,
        accessTokenEnvelope: "enc:access_token:k",
      }),
      api({
        listWebhooks: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      }),
    );
    await expect(result).resolves.toMatchObject({ outcome: "torn_down" });
  });

  it("reports a lost claim", async () => {
    const settle = vi.fn().mockResolvedValue("claim_lost");
    const result = await processCalcomConnectionWork(
      {
        store: {
          claimCalcomConnectionWork: vi.fn().mockResolvedValue(claim()),
          settleCalcomConnectionWork: settle,
        },
        api: api(),
        cipher,
        webhookUrl: (id) => id,
        newClaimToken: () => claimToken,
        newWebhookSecret: () => "s",
        now: () => new Date(),
      },
      null,
    );
    expect(result.outcome).toBe("claim_lost");
  });
});
