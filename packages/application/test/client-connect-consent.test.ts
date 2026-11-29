import { describe, expect, it, vi, type Mock } from "vitest";

import {
  acceptClientConnection,
  declineClientConnectConsent,
  loadClientConnectConsent,
  type AcceptClientConnectionCommand,
  type ClientConnectConsentPort,
} from "../src/client-connect-consent.ts";

const handleHash = "a".repeat(64);
const inviteTokenHash = "b".repeat(64);
const codeHash = "c".repeat(64);
const correlationId = "00000000-0000-4000-8000-000000000101";

type FakePort = {
  [K in keyof ClientConnectConsentPort]: Mock<ClientConnectConsentPort[K]>;
};

function port(): FakePort {
  return {
    loadClientConnectConsent: vi
      .fn<ClientConnectConsentPort["loadClientConnectConsent"]>()
      .mockResolvedValue({ outcome: "unavailable" }),
    acceptClientConnection: vi
      .fn<ClientConnectConsentPort["acceptClientConnection"]>()
      .mockResolvedValue({
        outcome: "connected",
        redirectUri: "https://claude.ai/cb",
        state: "state",
        outboxEventId: null,
      }),
    declineClientConnectConsent: vi
      .fn<ClientConnectConsentPort["declineClientConnectConsent"]>()
      .mockResolvedValue({ outcome: "unavailable" }),
  };
}

const existing: AcceptClientConnectionCommand = {
  handleHash,
  inviteTokenHash,
  contactName: "  Pat   Contact ",
  contactTitle: " Head of  People ",
  companyName: undefined,
  companyDomain: undefined,
  sourceGroups: ["gmail", "slack"],
  codeHash,
  correlationId,
};

const created: AcceptClientConnectionCommand = {
  ...existing,
  companyName: "  Nova   Labs ",
  companyDomain: " NOVA.example ",
};

describe("loading the consent page", () => {
  it("passes two well-formed hashes to the port and returns its answer", async () => {
    const fake = port();
    expect(
      await loadClientConnectConsent(fake, handleHash, inviteTokenHash),
    ).toStrictEqual({ outcome: "unavailable" });
    expect(fake.loadClientConnectConsent).toHaveBeenCalledExactlyOnceWith(
      handleHash,
      inviteTokenHash,
    );
  });

  it("answers a malformed handle as unavailable without a database call", async () => {
    const fake = port();
    for (const bad of [null, undefined, "", "nope", "A".repeat(64), 7]) {
      expect(
        await loadClientConnectConsent(fake, bad, inviteTokenHash),
      ).toStrictEqual({ outcome: "unavailable" });
    }
    expect(fake.loadClientConnectConsent).not.toHaveBeenCalled();
  });

  it("passes a missing or malformed invite hash as no invite, so the handle is still checked", async () => {
    const fake = port();
    for (const bad of [null, undefined, "", "nope", "B".repeat(64), 7]) {
      fake.loadClientConnectConsent.mockClear();
      await loadClientConnectConsent(fake, handleHash, bad);
      expect(fake.loadClientConnectConsent).toHaveBeenCalledExactlyOnceWith(
        handleHash,
        null,
      );
    }
  });
});

describe("allowing a connection", () => {
  it("cleans the identity and sends no company fields for an existing Company", async () => {
    const fake = port();
    const result = await acceptClientConnection(fake, existing);
    expect(result.outcome).toBe("connected");
    expect(fake.acceptClientConnection).toHaveBeenCalledExactlyOnceWith({
      handleHash,
      inviteTokenHash,
      contactName: "Pat Contact",
      contactTitle: "Head of People",
      companyName: null,
      companyDomain: null,
      sourceGroups: ["slack", "gmail"],
      codeHash,
      correlationId,
    });
  });

  it("cleans a new company's name and domain", async () => {
    const fake = port();
    await acceptClientConnection(fake, created);
    expect(fake.acceptClientConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: "Nova Labs",
        companyDomain: "nova.example",
      }),
    );
  });

  it("treats a blank domain as none and a null name as absent", async () => {
    const fake = port();
    await acceptClientConnection(fake, { ...created, companyDomain: "  " });
    expect(fake.acceptClientConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        companyName: "Nova Labs",
        companyDomain: null,
      }),
    );
    await acceptClientConnection(fake, { ...existing, companyName: null });
    expect(fake.acceptClientConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({ companyName: null, companyDomain: null }),
    );
  });

  it("answers a malformed handle as unavailable and a malformed invite as invite_required", async () => {
    const fake = port();
    expect(
      await acceptClientConnection(fake, { ...existing, handleHash: "x" }),
    ).toStrictEqual({ outcome: "unavailable" });
    expect(
      await acceptClientConnection(fake, {
        ...existing,
        inviteTokenHash: null,
      }),
    ).toStrictEqual({ outcome: "invite_required" });
    expect(fake.acceptClientConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["a blank name", { contactName: "   " }],
    ["a control character in the name", { contactName: "Pat\u0000" }],
    ["a name over 200 characters", { contactName: "p".repeat(201) }],
    ["a name that is not text", { contactName: 5 }],
    ["a blank title", { contactTitle: "" }],
    ["a title over 200 characters", { contactTitle: "t".repeat(201) }],
    ["no sources", { sourceGroups: [] }],
    ["an unknown source", { sourceGroups: ["slack", "dropbox"] }],
    ["a repeated source", { sourceGroups: ["slack", "slack"] }],
    ["sources that are not a list", { sourceGroups: "slack" }],
    ["a malformed code hash", { codeHash: "XYZ" }],
    ["a missing correlation id", { correlationId: null }],
    ["a malformed correlation id", { correlationId: "not-a-uuid" }],
    [
      "a company domain for an existing Company",
      { companyDomain: "a.example" },
    ],
  ])("refuses %s without a database call", async (_label, override) => {
    const fake = port();
    expect(
      await acceptClientConnection(fake, { ...existing, ...override }),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(fake.acceptClientConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["a blank company name", { companyName: "  " }],
    ["a company name that is not text", { companyName: 4 }],
    ["a company name over 200 characters", { companyName: "n".repeat(201) }],
    ["a company name with a control character", { companyName: "Nova\u0007" }],
    ["a domain with a path", { companyDomain: "nova.example/path" }],
    ["a domain with a scheme", { companyDomain: "https://nova.example" }],
    ["an address as the domain", { companyDomain: "10.0.0.1" }],
    ["a domain that is not text", { companyDomain: 9 }],
  ])(
    "refuses a new company with %s without a database call",
    async (_label, override) => {
      const fake = port();
      expect(
        await acceptClientConnection(fake, { ...created, ...override }),
      ).toStrictEqual({ outcome: "invalid_request" });
      expect(fake.acceptClientConnection).not.toHaveBeenCalled();
    },
  );

  it("passes every closed outcome of the door through", async () => {
    for (const outcome of [
      "needs_review",
      "unavailable",
      "invite_required",
      "invalid_request",
    ] as const) {
      const fake = port();
      fake.acceptClientConnection.mockResolvedValue({ outcome });
      expect(await acceptClientConnection(fake, created)).toStrictEqual({
        outcome,
      });
    }
  });
});

describe("denying a connection", () => {
  it("passes the handle hash to the port", async () => {
    const fake = port();
    fake.declineClientConnectConsent.mockResolvedValue({
      outcome: "declined",
      redirectUri: "https://claude.ai/cb",
      state: "state",
    });
    expect(await declineClientConnectConsent(fake, handleHash)).toStrictEqual({
      outcome: "declined",
      redirectUri: "https://claude.ai/cb",
      state: "state",
    });
    expect(fake.declineClientConnectConsent).toHaveBeenCalledExactlyOnceWith(
      handleHash,
    );
  });

  it("answers a malformed handle as unavailable without a database call", async () => {
    const fake = port();
    for (const bad of [null, undefined, "", "nope", 3]) {
      expect(await declineClientConnectConsent(fake, bad)).toStrictEqual({
        outcome: "unavailable",
      });
    }
    expect(fake.declineClientConnectConsent).not.toHaveBeenCalled();
  });
});
