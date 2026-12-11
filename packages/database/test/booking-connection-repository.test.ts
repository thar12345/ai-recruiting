import { describe, expect, it, vi } from "vitest";

import {
  createBookingConnectionRepository,
  createBookingConnectionWorkerRepository,
} from "../src/booking-connection-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id };
const hash = "a".repeat(64);
const otherHash = "b".repeat(64);
const envelope = `v1.1.${"A".repeat(16)}.${"B".repeat(22)}`;
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
function call(execute: ReturnType<typeof vi.fn>) {
  const [strings, ...values] = execute.mock.calls[0] as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("$"), values };
}

describe("booking connection database boundary", () => {
  it("reads an accepted invitation and every refusal", async () => {
    const execute = rows({
      outcome: "accepted",
      invitationId: id,
      expiresAt: "2026-12-02T00:00:00+00:00",
    });
    const command = {
      companyId: id,
      email: "lee@example.com",
      tokenHash: hash,
      idempotencyKey: id,
      correlationId: id,
    };
    await expect(
      createBookingConnectionRepository(execute, error).createBookingInvitation(
        actor,
        command,
      ),
    ).resolves.toEqual({
      outcome: "accepted",
      invitationId: id,
      expiresAt: "2026-12-02T00:00:00+00:00",
    });
    expect(call(execute).text).toContain(
      "private.create_booking_connect_invitation(",
    );
    expect(call(execute).values).toEqual([
      id,
      id,
      id,
      "lee@example.com",
      hash,
      id,
      id,
    ]);
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "not_found",
      "idempotency_conflict",
    ]) {
      await expect(
        createBookingConnectionRepository(
          rows({ outcome }),
          error,
        ).createBookingInvitation(actor, command),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a malformed token hash or provider before touching the database", async () => {
    const execute = vi.fn();
    const repository = createBookingConnectionRepository(execute, error);
    await expect(repository.loadBookingInvitation("nope")).rejects.toThrow(
      "database_unavailable",
    );
    await expect(
      repository.beginBookingOAuth(
        // @ts-expect-error a provider outside the closed set
        "outlook",
        { tokenHash: hash, stateHash: otherHash, verifierEnvelope: envelope },
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a plaintext credential where an envelope belongs", async () => {
    const execute = vi.fn();
    const repository = createBookingConnectionRepository(execute, error);
    await expect(
      repository.submitCalcomApiKey(hash, "cal_live_0123456789abcdef"),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.completeBookingOAuth("calcom", {
        stateHash: hash,
        codeEnvelope: "plain-code",
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads the hiring manager list with roles, links and provider strictly", async () => {
    const manager = {
      email: "lee@example.com",
      roleTitles: ["Engineer", "Designer"],
      roles: [
        {
          roleId: id,
          title: "Engineer",
          linkTool: "calendly",
          schedulingUrl: "https://calendly.com/acme-team/intro",
        },
        { roleId: id, title: "Designer", linkTool: null, schedulingUrl: null },
      ],
      connection: {
        id,
        provider: "calendly",
        status: "connected",
        workOperation: null,
        lastErrorCode: null,
        connectedAt: "2026-11-25T00:00:00+00:00",
        emailMismatch: false,
        schedulingUrl: "https://calendly.com/lee",
      },
      invitation: {
        id,
        status: "connected",
        expiresAt: "2026-12-02T00:00:00+00:00",
      },
    };
    const value = {
      outcome: "loaded",
      companyId: id,
      hiringManagers: [manager],
    };
    const execute = rows(value);
    await expect(
      createBookingConnectionRepository(execute, error).loadBookingConnections(
        actor,
        id,
      ),
    ).resolves.toEqual({
      ...value,
      // The door still returns roleTitles for older builds; nothing reads it.
      hiringManagers: [{ ...manager, roleTitles: undefined }],
    });
    // The first door's exact-key reader in deployed builds never sees the
    // scheduling links.
    expect(call(execute).text).toContain(
      "private.load_booking_connections_v2(",
    );
    for (const malformed of [
      { ...manager, extra: 1 },
      {
        ...manager,
        roles: [
          {
            roleId: id,
            title: "Engineer",
            linkTool: "zoom",
            schedulingUrl: null,
          },
        ],
      },
      {
        ...manager,
        roles: [{ roleId: id, title: "Engineer", linkTool: "calendly" }],
      },
      {
        ...manager,
        roles: [
          {
            roleId: id,
            title: "Engineer",
            linkTool: "calendly",
            schedulingUrl: 7,
          },
        ],
      },
      {
        ...manager,
        connection: Object.fromEntries(
          Object.entries(manager.connection).filter(
            ([key]) => key !== "schedulingUrl",
          ),
        ),
      },
      {
        ...manager,
        connection: { ...manager.connection, schedulingUrl: false },
      },
      {
        ...manager,
        connection: { ...manager.connection, provider: "outlook" },
      },
      {
        email: manager.email,
        roleTitles: [],
        connection: null,
        invitation: null,
      },
    ])
      await expect(
        createBookingConnectionRepository(
          rows({ ...value, hiringManagers: [malformed] }),
          error,
        ).loadBookingConnections(actor, id),
      ).rejects.toThrow("database_unavailable");
  });

  it("reads a public link with the provider it connected and the live one", async () => {
    const link = {
      outcome: "loaded",
      invitationId: id,
      companyName: "Synthetic Co",
      email: "lee@example.com",
      expiresAt: "2026-12-02T00:00:00+00:00",
      status: "pending",
      errorCode: null,
      provider: null,
      liveProvider: "calendly",
    };
    const execute = rows(link);
    await expect(
      createBookingConnectionRepository(execute, error).loadBookingInvitation(
        hash,
      ),
    ).resolves.toEqual(link);
    expect(call(execute).text).toContain(
      "private.load_booking_connect_invitation(",
    );
    expect(call(execute).values).toEqual([hash]);
    for (const malformed of [
      { ...link, liveProvider: "outlook" },
      { ...link, liveProvider: undefined },
    ])
      await expect(
        createBookingConnectionRepository(
          rows(malformed),
          error,
        ).loadBookingInvitation(hash),
      ).rejects.toThrow("database_unavailable");
  });

  it("reads the provider of an abandoned sign-in strictly", async () => {
    for (const value of [null, "calcom", "calendly", "google_calendar"]) {
      const execute = rows(value);
      await expect(
        createBookingConnectionRepository(
          execute,
          error,
        ).loadAbandonedBookingOAuth(hash),
      ).resolves.toBe(value);
      expect(call(execute).text).toContain(
        "private.load_abandoned_booking_oauth(",
      );
      expect(call(execute).values).toEqual([hash]);
    }
    for (const malformed of ["outlook", "", 1, { provider: "calcom" }])
      await expect(
        createBookingConnectionRepository(
          rows(malformed),
          error,
        ).loadAbandonedBookingOAuth(hash),
      ).rejects.toThrow("database_unavailable");
    const execute = vi.fn();
    await expect(
      createBookingConnectionRepository(
        execute,
        error,
      ).loadAbandonedBookingOAuth("nope"),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("closes a refused sign-in by provider and state", async () => {
    for (const value of ["closed", "unavailable"]) {
      const execute = rows(value);
      await expect(
        createBookingConnectionRepository(execute, error).closeBookingOAuth(
          "google_calendar",
          hash,
        ),
      ).resolves.toBe(value);
      expect(call(execute).text).toContain("private.close_booking_oauth(");
      expect(call(execute).values).toEqual(["google_calendar", hash]);
    }
    await expect(
      createBookingConnectionRepository(
        rows("completed"),
        error,
      ).closeBookingOAuth("google_calendar", hash),
    ).rejects.toThrow("database_unavailable");
    const execute = vi.fn();
    await expect(
      createBookingConnectionRepository(execute, error).closeBookingOAuth(
        "google_calendar",
        "nope",
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends the provider to the sign-in doors and reads another provider's hold", async () => {
    const begin = rows({ outcome: "already_connected_other_provider" });
    await expect(
      createBookingConnectionRepository(begin, error).beginBookingOAuth(
        "calendly",
        { tokenHash: hash, stateHash: otherHash, verifierEnvelope: envelope },
      ),
    ).resolves.toEqual({ outcome: "already_connected_other_provider" });
    expect(call(begin).text).toContain("private.begin_booking_oauth(");
    expect(call(begin).values).toEqual(["calendly", hash, otherHash, envelope]);
    const complete = rows({ outcome: "already_connected_other_provider" });
    await expect(
      createBookingConnectionRepository(complete, error).completeBookingOAuth(
        "google_calendar",
        { stateHash: hash, codeEnvelope: envelope },
      ),
    ).resolves.toEqual({ outcome: "already_connected_other_provider" });
    expect(call(complete).text).toContain("private.complete_booking_oauth(");
    expect(call(complete).values).toEqual(["google_calendar", hash, envelope]);
  });

  it("reads public results and an unknown outcome fails closed", async () => {
    const repo = (value: unknown) =>
      createBookingConnectionRepository(rows(value), error);
    const submit = rows({
      outcome: "accepted",
      outboxEventId: id,
      correlationId: id,
    });
    await expect(
      createBookingConnectionRepository(submit, error).submitCalcomApiKey(
        hash,
        envelope,
      ),
    ).resolves.toEqual({
      outcome: "accepted",
      outboxEventId: id,
      correlationId: id,
    });
    expect(call(submit).text).toContain("private.submit_calcom_api_key(");
    await expect(
      repo({ outcome: "pending" }).completeBookingOAuth("calcom", {
        stateHash: hash,
        codeEnvelope: envelope,
      }),
    ).resolves.toEqual({ outcome: "pending" });
    // The doors that predate a second provider never answer it.
    await expect(
      repo({
        outcome: "already_connected_other_provider",
      }).submitCalcomApiKey(hash, envelope),
    ).rejects.toThrow("database_unavailable");
    const disconnect = rows({ outcome: "connected" });
    await expect(
      createBookingConnectionRepository(
        disconnect,
        error,
      ).disconnectBookingByInvitation(hash),
    ).rejects.toThrow("database_unavailable");
    expect(call(disconnect).text).toContain(
      "private.disconnect_booking_connection_by_invitation(",
    );
  });

  it("disconnects through the neutral Member door", async () => {
    const execute = rows({
      outcome: "accepted",
      outboxEventId: null,
      correlationId: id,
    });
    await expect(
      createBookingConnectionRepository(
        execute,
        error,
      ).disconnectBookingConnection(actor, {
        connectionId: id,
        correlationId: id,
      }),
    ).resolves.toEqual({ outcome: "accepted", outboxEventId: null });
    expect(call(execute).text).toContain(
      "private.disconnect_booking_connection(",
    );
  });
});

describe("booking connection worker database boundary", () => {
  const claim = {
    connectionId: id,
    publicId: id,
    provider: "calcom",
    operation: "setup",
    authKind: "api_key",
    attempt: 1,
    credentialEnvelope: envelope,
    verifierEnvelope: null,
    accessTokenEnvelope: null,
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    subscriptionId: null,
    subscriptionCreator: null,
    subscriptionResourceId: null,
  };

  it("claims one provider's work with envelopes only", async () => {
    const execute = rows(claim);
    await expect(
      createBookingConnectionWorkerRepository(
        execute,
        error,
      ).claimBookingConnectionWork("calcom", null, id),
    ).resolves.toEqual(claim);
    expect(call(execute).text).toContain(
      "private.claim_booking_connection_work(",
    );
    expect(call(execute).values).toEqual(["calcom", null, id]);
    for (const malformed of [
      { ...claim, credentialEnvelope: "cal_live_plain" },
      { ...claim, provider: "calendly" },
      { ...claim, webhookId: null },
    ])
      await expect(
        createBookingConnectionWorkerRepository(
          rows(malformed),
          error,
        ).claimBookingConnectionWork("calcom", null, id),
      ).rejects.toThrow("database_unavailable");
    await expect(
      createBookingConnectionWorkerRepository(
        rows(null),
        error,
      ).claimBookingConnectionWork("calcom", id, id),
    ).resolves.toBeNull();
  });

  it("settles through the fence with the neutral settlement keys", async () => {
    const connected = {
      outcome: "connected" as const,
      accessTokenEnvelope: envelope,
      refreshTokenEnvelope: null,
      accessTokenExpiresAt: null,
      providerUserId: "42",
      providerEmail: "lee@example.com",
      providerSchedulingUrl: null,
      subscriptionId: "7",
      webhookSecretEnvelope: envelope,
      subscriptionCreator: null,
      subscriptionResourceId: null,
      subscriptionExpiresAt: null,
      syncToken: null,
    };
    const execute = rows("settled");
    await expect(
      createBookingConnectionWorkerRepository(
        execute,
        error,
      ).settleBookingConnectionWork(id, id, connected),
    ).resolves.toBe("settled");
    expect(call(execute).text).toContain(
      "private.settle_booking_connection_work(",
    );
    expect(JSON.parse(String(call(execute).values[2]))).toEqual(connected);
    const refused = vi.fn();
    await expect(
      createBookingConnectionWorkerRepository(
        refused,
        error,
      ).settleBookingConnectionWork(id, id, {
        ...connected,
        accessTokenEnvelope: "plain-token",
      }),
    ).rejects.toThrow("database_unavailable");
    expect(refused).not.toHaveBeenCalled();
    await expect(
      createBookingConnectionWorkerRepository(
        rows("settled"),
        error,
      ).settleBookingConnectionWork(id, id, { outcome: "torn_down" }),
    ).resolves.toBe("settled");
  });

  it("takes the token lease and reads every outcome", async () => {
    const taken = {
      outcome: "taken",
      connectionId: id,
      provider: "calcom",
      authKind: "oauth",
      accessTokenEnvelope: envelope,
      refreshTokenEnvelope: envelope,
      accessTokenExpiresAt: "2026-12-10T01:00:00+00:00",
      leaseExpiresAt: "2026-12-10T00:01:00+00:00",
    };
    const execute = rows(taken);
    await expect(
      createBookingConnectionWorkerRepository(
        execute,
        error,
      ).takeBookingTokenLease(id, id, 60),
    ).resolves.toEqual({
      outcome: "taken",
      provider: "calcom",
      authKind: "oauth",
      accessTokenEnvelope: envelope,
      refreshTokenEnvelope: envelope,
      accessTokenExpiresAt: "2026-12-10T01:00:00+00:00",
    });
    expect(call(execute).text).toContain("private.take_booking_token_lease(");
    expect(call(execute).values).toEqual([id, id, 60]);
    await expect(
      createBookingConnectionWorkerRepository(
        rows({ outcome: "busy", leaseExpiresAt: taken.leaseExpiresAt }),
        error,
      ).takeBookingTokenLease(id, id, 60),
    ).resolves.toEqual({ outcome: "busy" });
    await expect(
      createBookingConnectionWorkerRepository(
        rows({ outcome: "unavailable" }),
        error,
      ).takeBookingTokenLease(id, id, 60),
    ).resolves.toEqual({ outcome: "unavailable" });
    for (const malformed of [
      { outcome: "invalid_request" },
      { ...taken, accessTokenEnvelope: "token" },
      { ...taken, connectionId: "20000000-0000-4000-8000-000000000002" },
    ])
      await expect(
        createBookingConnectionWorkerRepository(
          rows(malformed),
          error,
        ).takeBookingTokenLease(id, id, 60),
      ).rejects.toThrow("database_unavailable");
    const unsent = vi.fn();
    await expect(
      createBookingConnectionWorkerRepository(
        unsent,
        error,
      ).takeBookingTokenLease(id, id, 301),
    ).rejects.toThrow("database_unavailable");
    expect(unsent).not.toHaveBeenCalled();
  });

  it("stores rotated tokens compare-and-set and releases the lease", async () => {
    const store = rows({ outcome: "refresh_changed" });
    await expect(
      createBookingConnectionWorkerRepository(store, error).storeBookingTokens(
        id,
        id,
        {
          previousRefreshTokenEnvelope: envelope,
          accessTokenEnvelope: envelope,
          refreshTokenEnvelope: null,
          accessTokenExpiresAt: "2026-12-10T01:00:00+00:00",
        },
      ),
    ).resolves.toBe("refresh_changed");
    expect(call(store).text).toContain("private.store_booking_tokens(");
    expect(call(store).values).toEqual([
      id,
      id,
      envelope,
      envelope,
      null,
      "2026-12-10T01:00:00+00:00",
    ]);
    const unsent = vi.fn();
    await expect(
      createBookingConnectionWorkerRepository(unsent, error).storeBookingTokens(
        id,
        id,
        {
          previousRefreshTokenEnvelope: null,
          accessTokenEnvelope: "plain-token",
          refreshTokenEnvelope: null,
          accessTokenExpiresAt: null,
        },
      ),
    ).rejects.toThrow("database_unavailable");
    expect(unsent).not.toHaveBeenCalled();
    const release = rows({ outcome: "not_held" });
    await expect(
      createBookingConnectionWorkerRepository(
        release,
        error,
      ).releaseBookingTokenLease(id, id),
    ).resolves.toBe("not_held");
    expect(call(release).text).toContain(
      "private.release_booking_token_lease(",
    );
    await expect(
      createBookingConnectionWorkerRepository(
        rows({ outcome: "invalid_request" }),
        error,
      ).releaseBookingTokenLease(id, id),
    ).rejects.toThrow("database_unavailable");
  });
});
