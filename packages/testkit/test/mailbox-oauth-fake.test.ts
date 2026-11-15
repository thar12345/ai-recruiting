import type { ProviderCallContext } from "@provena/application";
import { describe, expect, it } from "vitest";

import { FakeMailboxOAuth, testUuid } from "../src/index.js";

const context: ProviderCallContext = {
  correlationId: testUuid(1),
  deadline: new Date("2026-11-12T12:00:10Z"),
  idempotencyKey: testUuid(2),
  providerConnectionId: testUuid(3),
  reconciliationTag: "synthetic",
};

describe("FakeMailboxOAuth", () => {
  it("does not invent connection success for an unscripted call", async () => {
    const fake = new FakeMailboxOAuth();
    expect((await fake.initializeGoogle(context)).outcome).toBe("rejected");
    expect(
      (await fake.consumeStatus({ sessionId: "missing" }, context)).outcome,
    ).toBe("ambiguous");
  });

  it("isolates session scripts and consumes terminal results once", async () => {
    const fake = new FakeMailboxOAuth();
    const session = { sessionId: "synthetic-session" };
    fake.scriptInitialize({
      outcome: "accepted",
      value: {
        ...session,
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/auth?state=synthetic",
        expiresAt: new Date("2026-11-12T12:10:00Z"),
      },
    });
    fake.scriptStatus(
      session.sessionId,
      { outcome: "accepted", value: { status: "pending" } },
      {
        outcome: "accepted",
        value: { status: "connected", email: "sender@example.invalid" },
      },
    );
    expect((await fake.initializeGoogle(context)).outcome).toBe("accepted");
    expect(
      (await fake.consumeStatus({ sessionId: "other" }, context)).outcome,
    ).toBe("ambiguous");
    expect(await fake.consumeStatus(session, context)).toMatchObject({
      value: { status: "pending" },
    });
    expect(await fake.consumeStatus(session, context)).toMatchObject({
      value: { status: "connected" },
    });
    expect((await fake.consumeStatus(session, context)).outcome).toBe(
      "ambiguous",
    );
    expect(fake.calls).toHaveLength(5);
    expect(JSON.stringify(fake.calls)).not.toContain(session.sessionId);
    expect(JSON.stringify(fake.calls)).not.toContain("sender@example.invalid");
  });
});
