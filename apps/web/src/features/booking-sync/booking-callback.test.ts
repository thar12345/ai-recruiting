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
  const closeSignIn = vi.fn().mockResolvedValue("unavailable");
  const wake = vi.fn();
  const handle = createHandleBookingCallback("calcom", {
    createStore: () => ({
      completeBookingOAuth: complete,
      closeBookingOAuth: closeSignIn,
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
  return { complete, closeSignIn, wake, handle };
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

  it("closes a declined sign-in's state and returns to the link as declined", async () => {
    const r = rig();
    r.closeSignIn.mockResolvedValue("closed");
    const response = await r.handle(
      request(`error=access_denied&state=${state}`),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=declined`,
    );
    expect(r.closeSignIn).toHaveBeenCalledWith(
      "calcom",
      createHash("sha256").update(state).digest("hex"),
    );
    expect(r.complete).not.toHaveBeenCalled();
    expect(r.wake).not.toHaveBeenCalled();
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
    const closeSignIn = vi.fn().mockResolvedValue("closed");
    const wake = vi.fn();
    const handle = createHandleBookingCallback("calendly", {
      createStore: () => ({
        completeBookingOAuth: complete,
        closeBookingOAuth: closeSignIn,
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
    return { complete, closeSignIn, wake, handle };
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

  it("closes a declined sign-in's state and returns to the link as declined", async () => {
    const r = calendlyRig();
    const response = await r.handle(
      calendlyRequest(
        `error=access_denied&error_description=denied&state=${state}`,
      ),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=declined`,
    );
    expect(r.closeSignIn).toHaveBeenCalledWith(
      "calendly",
      createHash("sha256").update(state).digest("hex"),
    );
    expect(r.complete).not.toHaveBeenCalled();
    expect(r.wake).not.toHaveBeenCalled();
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
describe("Google Calendar OAuth callback", () => {
  const googleCipher = createBookingSecretCipher("google_calendar", [
    { version: 1, key: randomBytes(32).toString("base64") },
  ]);

  function googleRig(
    result: unknown = {
      outcome: "accepted",
      outboxEventId: id,
      correlationId: id,
    },
  ) {
    const complete = vi.fn().mockResolvedValue(result);
    const closeSignIn = vi.fn().mockResolvedValue("closed");
    const wake = vi.fn();
    const handle = createHandleBookingCallback("google_calendar", {
      createStore: () => ({
        completeBookingOAuth: complete,
        closeBookingOAuth: closeSignIn,
        close: vi.fn().mockResolvedValue(undefined),
      }),
      runtime: () => ({
        provider: "google_calendar",
        cipher: googleCipher,
        apiKey: false,
        oauth: {
          redirectUri: "https://a.example/connect/google-calendar/callback",
          authorizationUrl: () => "https://accounts.google.com/auth" as const,
        },
      }),
      wake,
    });
    return { complete, closeSignIn, wake, handle };
  }

  const googleRequest = (
    query: string,
    cookie = `provena_google_calendar_connect=${token}`,
  ) =>
    new Request(
      `https://app.example.test/connect/google-calendar/callback?${query}`,
      { headers: { cookie } },
    );

  it("stores Google's encrypted code under the hashed state and clears only its own cookie", async () => {
    const r = googleRig();
    const response = await r.handle(
      googleRequest(
        `code=4/0-google-code&state=${state}&scope=email%20openid&authuser=0&prompt=consent`,
      ),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}`,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.getSetCookie()).toEqual([
      "provena_google_calendar_connect=; Path=/connect/google-calendar/callback; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
    const [provider, command] = r.complete.mock.calls[0] ?? [];
    expect(provider).toBe("google_calendar");
    expect(command.stateHash).toBe(
      createHash("sha256").update(state).digest("hex"),
    );
    expect(command.codeEnvelope).not.toContain("4/0-google-code");
    expect(
      googleCipher.decrypt("authorization_code", command.codeEnvelope),
    ).toBe("4/0-google-code");
    expect(r.wake).toHaveBeenCalledWith({
      correlationId: id,
      outboxEventId: id,
    });
  });

  it("ignores cal.com's cookie", async () => {
    const r = googleRig();
    const response = await r.handle(
      googleRequest(`code=x&state=${state}`, `provena_calcom_connect=${token}`),
    );
    expect(response.status).toBe(400);
  });

  it.each([
    ["access_denied", "declined"],
    ["admin_policy_enforced", "admin_blocked"],
    ["invalid_scope", "failed"],
  ])(
    "returns a %s refusal to the link as %s and stores nothing",
    async (error, refusal) => {
      const r = googleRig();
      const response = await r.handle(
        googleRequest(`error=${error}&state=${state}`),
      );
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        `https://app.example.test/connect/calendar/${token}?setup=${refusal}`,
      );
      expect(r.complete).not.toHaveBeenCalled();
      expect(r.wake).not.toHaveBeenCalled();
      expect(r.closeSignIn).toHaveBeenCalledWith(
        "google_calendar",
        createHash("sha256").update(state).digest("hex"),
      );
    },
  );

  it("shows a failed sign-in when Google returns a code after its state expired", async () => {
    const r = googleRig({ outcome: "unavailable" });
    const response = await r.handle(googleRequest(`code=x&state=${state}`));
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=failed`,
    );
    expect(r.closeSignIn).toHaveBeenCalledWith(
      "google_calendar",
      createHash("sha256").update(state).digest("hex"),
    );
    expect(r.wake).not.toHaveBeenCalled();
  });

  it("shows the stored state for a reloaded callback whose state was already used", async () => {
    const r = googleRig({ outcome: "unavailable" });
    r.closeSignIn.mockResolvedValueOnce("unavailable");
    const response = await r.handle(googleRequest(`code=x&state=${state}`));
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}`,
    );
  });

  it("still returns a refusal to the link when closing its state fails", async () => {
    const r = googleRig();
    r.closeSignIn.mockRejectedValue(new Error("database_unavailable"));
    const response = await r.handle(
      googleRequest(`error=access_denied&state=${state}`),
    );
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=declined`,
    );
  });

  it("stores nothing and names nothing for a malformed callback", async () => {
    const r = googleRig();
    for (const query of [
      "code=x&state=short",
      `code=${"x".repeat(2049)}&state=${state}`,
      "",
    ]) {
      const response = await r.handle(googleRequest(query));
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        `https://app.example.test/connect/calendar/${token}`,
      );
    }
    expect(r.complete).not.toHaveBeenCalled();
  });

  it("tells the link page when another provider already holds the hiring manager", async () => {
    const r = googleRig({ outcome: "already_connected_other_provider" });
    const response = await r.handle(googleRequest(`code=x&state=${state}`));
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calendar/${token}?setup=other_provider`,
    );
  });
});
