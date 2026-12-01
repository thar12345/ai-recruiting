import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  admitClientConnectionCall,
  authenticateMcpBearer,
  loadClientConnectionStatus,
  recordClientConnectionCall,
  type ClientConnectionCallPort,
  type RecordClientConnectionCallCommand,
} from "../src/client-connection-calls.ts";
import type { McpOAuthStore } from "../src/mcp-oauth.ts";

const publicOrigin = "https://mcp.example.test";
const resource = "https://mcp.example.test/mcp";
const connectionId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const correlationId = "33333333-3333-4333-8333-333333333333";
const token = "k".repeat(43);

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function bearerSetup() {
  const authenticateMcpToken = vi.fn<McpOAuthStore["authenticateMcpToken"]>();
  authenticateMcpToken.mockResolvedValue({
    outcome: "authenticated",
    grantId: "44444444-4444-4444-8444-444444444444",
    connectionId,
    companyId,
    scopes: ["context:write", "offline_access"],
    accessExpiresAt: "2026-11-29T13:00:00.000Z",
  });
  return {
    authenticateMcpToken,
    dependencies: { store: { authenticateMcpToken }, crypto: { sha256Hex } },
  };
}

describe("authenticateMcpBearer", () => {
  it("resolves one connection and Company from a bearer token", async () => {
    const { authenticateMcpToken, dependencies } = bearerSetup();
    await expect(
      authenticateMcpBearer(dependencies, { publicOrigin }, `Bearer ${token}`),
    ).resolves.toStrictEqual({
      ok: true,
      scope: { connectionId, companyId },
      scopes: ["context:write", "offline_access"],
    });
    expect(authenticateMcpToken).toHaveBeenCalledExactlyOnceWith({
      accessHash: sha256Hex(token),
      resource,
    });
  });

  it("accepts the scheme in any letter case", async () => {
    for (const scheme of ["bearer", "BEARER", "BeArEr"]) {
      const { dependencies } = bearerSetup();
      const result = await authenticateMcpBearer(
        dependencies,
        { publicOrigin },
        `${scheme} ${token}`,
      );
      expect(result.ok).toBe(true);
    }
  });

  it("never gives the store the raw token", async () => {
    const { authenticateMcpToken, dependencies } = bearerSetup();
    await authenticateMcpBearer(
      dependencies,
      { publicOrigin },
      `Bearer ${token}`,
    );
    expect(JSON.stringify(authenticateMcpToken.mock.calls)).not.toContain(
      token,
    );
  });

  it("calls a missing or blank header missing and does not ask the store", async () => {
    for (const header of [null, "", "   "]) {
      const { authenticateMcpToken, dependencies } = bearerSetup();
      await expect(
        authenticateMcpBearer(dependencies, { publicOrigin }, header),
      ).resolves.toStrictEqual({ ok: false, reason: "missing" });
      expect(authenticateMcpToken).not.toHaveBeenCalled();
    }
  });

  it("calls every other shape invalid and does not ask the store", async () => {
    for (const header of [
      `Basic ${token}`,
      `Bearer${token}`,
      `Bearer  ${token}`,
      `Bearer ${token} extra`,
      `Bearer ${token.slice(1)}`,
      `Bearer ${token}x`,
      `Bearer ${"!".repeat(43)}`,
      "Bearer",
      "Bearer ",
      token,
    ]) {
      const { authenticateMcpToken, dependencies } = bearerSetup();
      await expect(
        authenticateMcpBearer(dependencies, { publicOrigin }, header),
      ).resolves.toStrictEqual({ ok: false, reason: "invalid" });
      expect(authenticateMcpToken).not.toHaveBeenCalled();
    }
  });

  it("calls an unauthenticated answer invalid", async () => {
    const { authenticateMcpToken, dependencies } = bearerSetup();
    authenticateMcpToken.mockResolvedValueOnce({ outcome: "unauthenticated" });
    await expect(
      authenticateMcpBearer(dependencies, { publicOrigin }, `Bearer ${token}`),
    ).resolves.toStrictEqual({ ok: false, reason: "invalid" });
  });

  it("lets a store failure reach the caller", async () => {
    const { authenticateMcpToken, dependencies } = bearerSetup();
    authenticateMcpToken.mockRejectedValueOnce(new Error("database"));
    await expect(
      authenticateMcpBearer(dependencies, { publicOrigin }, `Bearer ${token}`),
    ).rejects.toThrow("database");
  });
});

function fakePort() {
  const port = {
    admitClientConnectionCall: vi
      .fn<ClientConnectionCallPort["admitClientConnectionCall"]>()
      .mockResolvedValue({ outcome: "admitted" }),
    recordClientConnectionCall: vi
      .fn<ClientConnectionCallPort["recordClientConnectionCall"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    loadClientConnectionStatus: vi
      .fn<ClientConnectionCallPort["loadClientConnectionStatus"]>()
      .mockResolvedValue({
        outcome: "loaded",
        companyName: "Acme",
        contactName: "Ada",
        sourceGroups: ["gmail"],
        openRequest: false,
      }),
  };
  return port;
}

const scope = { connectionId, companyId };
const call: RecordClientConnectionCallCommand = {
  ...scope,
  tool: "provena_connection_status",
  outcome: "ok",
  durationMs: 12,
  correlationId,
};

describe("admitClientConnectionCall", () => {
  it("passes only the two identifiers through", async () => {
    const port = fakePort();
    const wide = { ...scope, extra: "x" };
    await expect(admitClientConnectionCall(port, wide)).resolves.toStrictEqual({
      outcome: "admitted",
    });
    expect(port.admitClientConnectionCall).toHaveBeenCalledExactlyOnceWith(
      scope,
    );
  });

  it("refuses a bad identifier before the door", async () => {
    const port = fakePort();
    for (const bad of [
      { connectionId: "nope", companyId },
      { connectionId, companyId: "" },
      { connectionId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", companyId },
    ]) {
      await expect(admitClientConnectionCall(port, bad)).resolves.toStrictEqual(
        { outcome: "invalid_request" },
      );
    }
    expect(port.admitClientConnectionCall).not.toHaveBeenCalled();
  });

  it("returns a rate limit with its hint unchanged", async () => {
    const port = fakePort();
    port.admitClientConnectionCall.mockResolvedValueOnce({
      outcome: "rate_limited",
      window: "minute",
      retryAfterSeconds: 17,
    });
    await expect(admitClientConnectionCall(port, scope)).resolves.toStrictEqual(
      {
        outcome: "rate_limited",
        window: "minute",
        retryAfterSeconds: 17,
      },
    );
  });
});

describe("recordClientConnectionCall", () => {
  it("passes a valid call through", async () => {
    const port = fakePort();
    await expect(recordClientConnectionCall(port, call)).resolves.toStrictEqual(
      { outcome: "recorded" },
    );
    expect(port.recordClientConnectionCall).toHaveBeenCalledExactlyOnceWith(
      call,
    );
  });

  it("refuses a bad shape before the door", async () => {
    const port = fakePort();
    const bad: RecordClientConnectionCallCommand[] = [
      { ...call, connectionId: "x" },
      { ...call, companyId: "x" },
      { ...call, correlationId: "x" },
      { ...call, tool: "Bad Tool" },
      { ...call, tool: "" },
      { ...call, outcome: "unknown" as never },
      { ...call, durationMs: -1 },
      { ...call, durationMs: 300_001 },
      { ...call, durationMs: 1.5 },
      { ...call, durationMs: Number.NaN },
    ];
    for (const command of bad) {
      await expect(
        recordClientConnectionCall(port, command),
      ).resolves.toStrictEqual({ outcome: "invalid_request" });
    }
    expect(port.recordClientConnectionCall).not.toHaveBeenCalled();
  });

  it("accepts the duration bounds", async () => {
    const port = fakePort();
    for (const durationMs of [0, 300_000]) {
      await recordClientConnectionCall(port, { ...call, durationMs });
    }
    expect(port.recordClientConnectionCall).toHaveBeenCalledTimes(2);
  });
});

describe("loadClientConnectionStatus", () => {
  it("returns what the door loaded", async () => {
    const port = fakePort();
    await expect(
      loadClientConnectionStatus(port, scope),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      companyName: "Acme",
      contactName: "Ada",
      sourceGroups: ["gmail"],
      openRequest: false,
    });
    expect(port.loadClientConnectionStatus).toHaveBeenCalledExactlyOnceWith(
      scope,
    );
  });

  it("refuses a bad identifier before the door", async () => {
    const port = fakePort();
    await expect(
      loadClientConnectionStatus(port, { connectionId: "x", companyId }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(port.loadClientConnectionStatus).not.toHaveBeenCalled();
  });
});
