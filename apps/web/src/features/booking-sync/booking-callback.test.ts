// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: vi.fn(),
}));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));

import { createBookingSecretCipher } from "@provena/integrations/booking-sync/ingress";

import { createHandleBookingCallback } from "./booking-callback.server";

const token = "t".repeat(43);
const state = "s".repeat(43);
const id = "00000000-0000-4000-8000-000000000001";
const cipher = createBookingSecretCipher("calcom", [
  { version: 1, key: randomBytes(32).toString("base64") },
]);

function rig(
  result: unknown = {
    outcome: "accepted",
    outboxEventId: id,
    correlationId: id,
  },
) {
  const complete = vi.fn().mockResolvedValue(result);
  const wake = vi.fn();
  const handle = createHandleBookingCallback("calcom", {
    createStore: () => ({
      completeBookingOAuth: complete,
      close: vi.fn().mockResolvedValue(undefined),
    }),
    runtime: () => ({
      provider: "calcom",
      cipher,
      apiKey: true,
      oauth: {
        redirectUri: "https://a.example/cb",
        authorizationUrl: () => "https://app.cal.com/auth" as const,
      },
    }),
    wake,
  });
  return { complete, wake, handle };
}

const request = (query: string, cookie = `provena_calcom_connect=${token}`) =>
  new Request(`https://app.example.test/connect/calcom/callback?${query}`, {
    headers: { cookie },
  });

function clearedPaths(response: Response): readonly string[] {
  return response.headers
    .getSetCookie()
    .map((header) => {
      expect(header).toMatch(/^provena_calcom_connect=; /u);
      expect(header).toContain("Max-Age=0");
      return /Path=([^;]+)/u.exec(header)?.[1] ?? "";
    })
    .sort();
}

describe("booking OAuth callback", () => {
  it("stores the encrypted code under the hashed state and returns to the calendar link", async () => {
    const r = rig();
    const response = await r.handle(
      request(`code=one-time-code&state=${state}`),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}`,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const [provider, command] = r.complete.mock.calls[0] ?? [];
    expect(provider).toBe("calcom");
    expect(command.stateHash).toBe(
      createHash("sha256").update(state).digest("hex"),
    );
    expect(command.codeEnvelope).not.toContain("one-time-code");
    expect(cipher.decrypt("authorization_code", command.codeEnvelope)).toBe(
      "one-time-code",
    );
    expect(r.wake).toHaveBeenCalledWith({
      correlationId: id,
      outboxEventId: id,
    });
  });

  it("clears the cookie at the callback and at the path an earlier build used, never wider", async () => {
    const r = rig();
    for (const response of [
      await r.handle(request(`code=x&state=${state}`)),
      await r.handle(request(`error=access_denied&state=${state}`)),
      await r.handle(request(`code=x&state=${state}`, "")),
    ])
      expect(clearedPaths(response)).toEqual([
        "/connect/calcom",
        "/connect/calcom/callback",
      ]);
  });

  it("stores nothing for a denial, a malformed state or a missing cookie", async () => {
    const r = rig();
    expect(
      (await r.handle(request(`error=access_denied&state=${state}`))).status,
    ).toBe(303);
    expect((await r.handle(request("code=x&state=short"))).status).toBe(303);
    expect(r.complete).not.toHaveBeenCalled();
    expect((await r.handle(request(`code=x&state=${state}`, ""))).status).toBe(
      400,
    );
  });

  it("still returns to the link when the state was already used", async () => {
    const r = rig({ outcome: "unavailable" });
    const response = await r.handle(request(`code=x&state=${state}`));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}`,
    );
    expect(r.wake).not.toHaveBeenCalled();
  });

  it("tells the link page when another provider already holds the hiring manager", async () => {
    const r = rig({ outcome: "already_connected_other_provider" });
    const response = await r.handle(request(`code=x&state=${state}`));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=other_provider`,
    );
    expect(r.wake).not.toHaveBeenCalled();
  });
});

describe("Calendly OAuth callback", () => {
  const calendlyCipher = createBookingSecretCipher("calendly", [
    { version: 1, key: randomBytes(32).toString("base64") },
  ]);

  function calendlyRig() {
    const complete = vi.fn().mockResolvedValue({
      outcome: "accepted",
      outboxEventId: id,
      correlationId: id,
    });
    const wake = vi.fn();
    const handle = createHandleBookingCallback("calendly", {
      createStore: () => ({
        completeBookingOAuth: complete,
        close: vi.fn().mockResolvedValue(undefined),
      }),
      runtime: (provider) =>
        provider === "calendly"
          ? {
              provider: "calendly",
              cipher: calendlyCipher,
              apiKey: false,
              oauth: {
                redirectUri:
                  "https://app.example.test/connect/calendly/callback",
                authorizationUrl: () =>
                  "https://auth.calendly.com/oauth/authorize" as const,
              },
            }
          : null,
      wake,
    });
    return { complete, wake, handle };
  }

  const calendlyRequest = (
    query: string,
    cookie = `provena_calendly_connect=${token}`,
  ) =>
    new Request(`https://app.example.test/connect/calendly/callback?${query}`, {
      headers: { cookie },
    });

  it("stores the code encrypted under Calendly's key for Calendly's state", async () => {
    const r = calendlyRig();
    const response = await r.handle(
      calendlyRequest(`code=calendly-code&state=${state}`),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}`,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const [provider, command] = r.complete.mock.calls[0] ?? [];
    expect(provider).toBe("calendly");
    expect(command.stateHash).toBe(
      createHash("sha256").update(state).digest("hex"),
    );
    expect(command.codeEnvelope).not.toContain("calendly-code");
    expect(
      calendlyCipher.decrypt("authorization_code", command.codeEnvelope),
    ).toBe("calendly-code");
    expect(
      cipher.decrypt("authorization_code", command.codeEnvelope),
    ).toBeNull();
    expect(r.wake).toHaveBeenCalledOnce();
  });

  it("clears only its own cookie, at its own callback", async () => {
    const r = calendlyRig();
    const response = await r.handle(calendlyRequest(`code=x&state=${state}`));
    expect(response.headers.getSetCookie()).toEqual([
      "provena_calendly_connect=; Path=/connect/calendly/callback; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
  });

  it("stores nothing for a denial, and never reads cal.com's cookie as its link", async () => {
    const r = calendlyRig();
    expect(
      (
        await r.handle(
          calendlyRequest(
            `error=access_denied&error_description=denied&state=${state}`,
          ),
        )
      ).status,
    ).toBe(303);
    expect(
      (
        await r.handle(
          calendlyRequest(
            `code=x&state=${state}`,
            `provena_calcom_connect=${token}`,
          ),
        )
      ).status,
    ).toBe(400);
    // Only the second request carried a code; it had no Calendly cookie, so
    // it cannot be sent back to a link.
    expect(r.complete).toHaveBeenCalledTimes(1);
  });
});
