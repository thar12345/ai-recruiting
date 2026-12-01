import { describe, expect, it } from "vitest";

import {
  FakeMcpConnectionStore,
  type FakeMcpConnection,
} from "../src/index.js";

const acme: FakeMcpConnection = {
  connectionId: "10000000-0000-4000-8000-000000000001",
  companyId: "10000000-0000-4000-8000-0000000000a1",
  companyName: "Acme",
  contactName: "Ada",
  sourceGroups: ["slack", "gmail"],
};
const beta: FakeMcpConnection = {
  connectionId: "20000000-0000-4000-8000-000000000002",
  companyId: "20000000-0000-4000-8000-0000000000b2",
  companyName: "Beta",
  contactName: "Bo",
  sourceGroups: ["notion"],
};
const hashes = { acme: "a".repeat(64), beta: "b".repeat(64) };
const resource = "https://mcp.example.test/mcp";

function store() {
  return new FakeMcpConnectionStore()
    .grant(hashes.acme, acme)
    .grant(hashes.beta, beta, ["context:write", "offline_access"]);
}

describe("FakeMcpConnectionStore", () => {
  it("resolves each token to its own connection and Company", async () => {
    const fake = store();
    await expect(
      fake.authenticateMcpToken({ accessHash: hashes.acme, resource }),
    ).resolves.toMatchObject({
      outcome: "authenticated",
      connectionId: acme.connectionId,
      companyId: acme.companyId,
      scopes: ["context:write"],
    });
    await expect(
      fake.authenticateMcpToken({ accessHash: hashes.beta, resource }),
    ).resolves.toMatchObject({
      outcome: "authenticated",
      companyId: beta.companyId,
      scopes: ["context:write", "offline_access"],
    });
    await expect(
      fake.authenticateMcpToken({ accessHash: "c".repeat(64), resource }),
    ).resolves.toStrictEqual({ outcome: "unauthenticated" });
  });

  it("stops authenticating a deactivated connection", async () => {
    const fake = store().deactivate(acme.connectionId);
    await expect(
      fake.authenticateMcpToken({ accessHash: hashes.acme, resource }),
    ).resolves.toStrictEqual({ outcome: "unauthenticated" });
  });

  it("loads only the status of the pair it is given", async () => {
    const fake = store();
    await expect(fake.loadClientConnectionStatus(acme)).resolves.toStrictEqual({
      outcome: "loaded",
      companyName: "Acme",
      contactName: "Ada",
      sourceGroups: ["gmail", "slack"],
      openRequest: false,
    });
    await expect(
      fake.loadClientConnectionStatus({
        connectionId: acme.connectionId,
        companyId: beta.companyId,
      }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("admits up to the limit, then answers rate_limited without counting", async () => {
    const fake = store();
    fake.perMinute = 2;
    for (let call = 0; call < 2; call += 1) {
      await expect(fake.admitClientConnectionCall(acme)).resolves.toStrictEqual(
        { outcome: "admitted" },
      );
    }
    await expect(fake.admitClientConnectionCall(acme)).resolves.toMatchObject({
      outcome: "rate_limited",
    });
    await expect(fake.admitClientConnectionCall(beta)).resolves.toStrictEqual({
      outcome: "admitted",
    });
  });

  it("records a call row and moves last seen only while active", async () => {
    const fake = store();
    const call = {
      connectionId: acme.connectionId,
      companyId: acme.companyId,
      tool: "provena_connection_status",
      outcome: "ok" as const,
      durationMs: 3,
      correlationId: "30000000-0000-4000-8000-000000000003",
    };
    await expect(fake.recordClientConnectionCall(call)).resolves.toStrictEqual({
      outcome: "recorded",
    });
    expect(fake.calls).toStrictEqual([call]);
    expect(fake.lastSeenOrdinal(acme.connectionId)).toBe(1);
    fake.deactivate(acme.connectionId);
    await fake.recordClientConnectionCall(call);
    expect(fake.calls).toHaveLength(2);
    expect(fake.lastSeenOrdinal(acme.connectionId)).toBe(1);
    await expect(
      fake.recordClientConnectionCall({ ...call, companyId: beta.companyId }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("fails the named door once", async () => {
    const fake = store();
    fake.failure = "admit";
    await expect(fake.admitClientConnectionCall(acme)).rejects.toThrow();
    await expect(fake.admitClientConnectionCall(acme)).resolves.toStrictEqual({
      outcome: "admitted",
    });
  });
});
