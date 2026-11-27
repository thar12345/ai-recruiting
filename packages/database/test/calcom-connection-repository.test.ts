import { describe, expect, it, vi } from "vitest";

import {
  createCalcomConnectionRepository,
  createCalcomConnectionWorkerRepository,
} from "../src/calcom-connection-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id };
const hash = "a".repeat(64);
const envelope = `v1.1.${"A".repeat(16)}.${"B".repeat(22)}`;
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);

describe("cal.com connection database boundary", () => {
  it("reads an accepted invitation and every refusal", async () => {
    await expect(
      createCalcomConnectionRepository(
        rows({
          outcome: "accepted",
          invitationId: id,
          expiresAt: "2026-12-02T00:00:00+00:00",
        }),
        error,
      ).createCalcomInvitation(actor, {
        companyId: id,
        email: "lee@example.com",
        tokenHash: hash,
        idempotencyKey: id,
        correlationId: id,
      }),
    ).resolves.toEqual({
      outcome: "accepted",
      invitationId: id,
      expiresAt: "2026-12-02T00:00:00+00:00",
    });
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "not_found",
      "idempotency_conflict",
    ]) {
      await expect(
        createCalcomConnectionRepository(
          rows({ outcome }),
          error,
        ).createCalcomInvitation(actor, {
          companyId: id,
          email: "lee@example.com",
          tokenHash: hash,
          idempotencyKey: id,
          correlationId: id,
        }),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a malformed token hash before touching the database", async () => {
    const execute = vi.fn();
    await expect(
      createCalcomConnectionRepository(execute, error).loadCalcomInvitation(
        "nope",
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a plaintext credential where an envelope belongs", async () => {
    const execute = vi.fn();
    await expect(
      createCalcomConnectionRepository(execute, error).submitCalcomApiKey(
        hash,
        "cal_live_0123456789abcdef",
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads the hiring manager list strictly", async () => {
    const value = {
      outcome: "loaded",
      companyId: id,
      hiringManagers: [
        {
          email: "lee@example.com",
          roleTitles: ["Engineer"],
          connection: {
            id,
            status: "connected",
            workOperation: null,
            lastErrorCode: null,
            connectedAt: "2026-11-25T00:00:00+00:00",
            emailMismatch: false,
          },
          invitation: {
            id,
            status: "connected",
            expiresAt: "2026-12-02T00:00:00+00:00",
          },
        },
      ],
    };
    await expect(
      createCalcomConnectionRepository(
        rows(value),
        error,
      ).loadCalcomConnections(actor, id),
    ).resolves.toEqual(value);
    await expect(
      createCalcomConnectionRepository(
        rows({
          ...value,
          hiringManagers: [{ ...value.hiringManagers[0], extra: 1 }],
        }),
        error,
      ).loadCalcomConnections(actor, id),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads public results and an unknown outcome fails closed", async () => {
    const repo = (value: unknown) =>
      createCalcomConnectionRepository(rows(value), error);
    await expect(
      repo({
        outcome: "accepted",
        outboxEventId: id,
        correlationId: id,
      }).submitCalcomApiKey(hash, envelope),
    ).resolves.toEqual({
      outcome: "accepted",
      outboxEventId: id,
      correlationId: id,
    });
    await expect(
      repo({ outcome: "pending" }).completeCalcomOAuth(hash, envelope),
    ).resolves.toEqual({
      outcome: "pending",
    });
    await expect(
      repo({ outcome: "connected" }).disconnectCalcomByInvitation(hash),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads a worker claim with envelopes only and settles through the fence", async () => {
    const claim = {
      connectionId: id,
      publicId: id,
      operation: "setup",
      authKind: "api_key",
      attempt: 1,
      credentialEnvelope: envelope,
      verifierEnvelope: null,
      accessTokenEnvelope: null,
      refreshTokenEnvelope: null,
      accessTokenExpiresAt: null,
      webhookId: null,
    };
    await expect(
      createCalcomConnectionWorkerRepository(
        rows(claim),
        error,
      ).claimCalcomConnectionWork(null, id),
    ).resolves.toEqual(claim);
    await expect(
      createCalcomConnectionWorkerRepository(
        rows({ ...claim, credentialEnvelope: "cal_live_plain" }),
        error,
      ).claimCalcomConnectionWork(null, id),
    ).rejects.toThrow("database_unavailable");
    await expect(
      createCalcomConnectionWorkerRepository(
        rows(null),
        error,
      ).claimCalcomConnectionWork(id, id),
    ).resolves.toBeNull();
    const execute = rows("settled");
    await expect(
      createCalcomConnectionWorkerRepository(
        execute,
        error,
      ).settleCalcomConnectionWork(id, id, {
        outcome: "torn_down",
      }),
    ).resolves.toBe("settled");
    await expect(
      createCalcomConnectionWorkerRepository(
        rows("settled"),
        error,
      ).settleCalcomConnectionWork(id, id, {
        outcome: "connected",
        accessTokenEnvelope: "plain-token",
        refreshTokenEnvelope: null,
        accessTokenExpiresAt: null,
        calcomUserId: 1,
        calcomEmail: null,
        webhookId: "1",
        webhookSecretEnvelope: envelope,
      }),
    ).rejects.toThrow("database_unavailable");
  });
});
