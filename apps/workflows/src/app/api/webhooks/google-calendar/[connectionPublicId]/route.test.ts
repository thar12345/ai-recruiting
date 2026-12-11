// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

import { timingSafeEqual } from "node:crypto";

import {
  createGoogleCalendarPingHandler,
  googleCalendarChannelTokenMatches,
  type GoogleCalendarPingDependencies,
  type GoogleCalendarPingOutcome,
  type GoogleCalendarSyncRequestOutcome,
} from "./handler";

const publicId = "00000000-0000-4000-8000-000000000c01";
const channelId = "00000000-0000-4000-8000-000000000c02";
const token = "t".repeat(43);
const envelope = "v1.1.synthetic-envelope";

function rig(
  options: {
    envelope?: string | null;
    requested?: GoogleCalendarSyncRequestOutcome;
    loadFails?: boolean;
    requestFails?: boolean;
    openFails?: boolean;
  } = {},
) {
  const dependencies = {
    loadChannelToken: vi.fn<GoogleCalendarPingDependencies["loadChannelToken"]>(
      async () => {
        if (options.loadFails === true) throw new Error("database_unavailable");
        return options.envelope === undefined ? envelope : options.envelope;
      },
    ),
    decryptToken: vi.fn((value: string): string | null =>
      value === envelope ? token : null,
    ),
    requestBookingSync: vi.fn(async () => {
      if (options.requestFails === true)
        throw new Error("database_unavailable");
      return options.requested ?? "requested";
    }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const open = vi.fn(() => {
    if (options.openFails === true)
      throw new Error("google_calendar_ping_unconfigured");
    return dependencies;
  });
  const logged: Array<[GoogleCalendarPingOutcome, number]> = [];
  const handle = createGoogleCalendarPingHandler(open, (outcome, status) => {
    logged.push([outcome, status]);
  });
  return { dependencies, open, logged, handle };
}

function ping(
  headers: Record<string, string> = {},
  omit: readonly string[] = [],
): Request {
  const all: Record<string, string> = {
    "x-goog-channel-id": channelId,
    "x-goog-channel-token": token,
    "x-goog-resource-state": "exists",
    "x-goog-resource-id": "synthetic-resource-1",
    "x-goog-message-number": "2",
    ...headers,
  };
  for (const name of omit) delete all[name];
  return new Request(
    `https://workflows.example.test/api/webhooks/google-calendar/${publicId}`,
    { method: "POST", headers: all },
  );
}

async function expectEmpty(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

describe("Google Calendar ping route", () => {
  it("requests one sync for an authenticated change ping", async () => {
    const r = rig();
    await expectEmpty(await r.handle(ping(), publicId.toUpperCase()), 200);
    expect(r.dependencies.loadChannelToken).toHaveBeenCalledWith(
      publicId,
      channelId,
    );
    expect(r.dependencies.decryptToken).toHaveBeenCalledWith(envelope);
    expect(r.dependencies.requestBookingSync).toHaveBeenCalledWith(
      publicId,
      channelId,
    );
    expect(r.dependencies.close).toHaveBeenCalledOnce();
    expect(r.logged).toEqual([["requested", 200]]);
  });

  it("requests a sync when a change says the resource no longer exists", async () => {
    const r = rig();
    await expectEmpty(
      await r.handle(ping({ "x-goog-resource-state": "not_exists" }), publicId),
      200,
    );
    expect(r.dependencies.requestBookingSync).toHaveBeenCalledOnce();
  });

  it("acknowledges the sync ping that opens a channel without requesting a sync", async () => {
    const r = rig();
    await expectEmpty(
      await r.handle(ping({ "x-goog-resource-state": "sync" }), publicId),
      200,
    );
    expect(r.dependencies.requestBookingSync).not.toHaveBeenCalled();
    expect(r.logged).toEqual([["acknowledged", 200]]);
  });

  it("drops a wrong token or one of another length with 200 and requests nothing", async () => {
    for (const wrong of [
      "u".repeat(43),
      "t".repeat(42),
      "t".repeat(44),
      `${token}x`,
    ]) {
      const r = rig();
      await expectEmpty(
        await r.handle(ping({ "x-goog-channel-token": wrong }), publicId),
        200,
      );
      expect(r.dependencies.requestBookingSync).not.toHaveBeenCalled();
      expect(r.logged).toEqual([["token_mismatch", 200]]);
    }
  });

  it("drops a ping whose stored token cannot be decrypted", async () => {
    const r = rig({ envelope: "v1.1.other-envelope" });
    await expectEmpty(await r.handle(ping(), publicId), 200);
    expect(r.dependencies.requestBookingSync).not.toHaveBeenCalled();
    expect(r.logged).toEqual([["token_mismatch", 200]]);
  });

  it("answers 200 for an unknown or disconnected connection, or a channel it does not hold", async () => {
    const r = rig({ envelope: null });
    await expectEmpty(await r.handle(ping(), publicId), 200);
    expect(r.dependencies.decryptToken).not.toHaveBeenCalled();
    expect(r.dependencies.requestBookingSync).not.toHaveBeenCalled();
    expect(r.logged).toEqual([["unknown_channel", 200]]);
  });

  it("authenticates a ping on the live or the staged channel against that channel's own token", async () => {
    const live = "00000000-0000-4000-8000-000000000c03";
    const staged = "00000000-0000-4000-8000-000000000c04";
    const tokens: Record<string, string> = {
      [live]: "l".repeat(43),
      [staged]: "s".repeat(43),
    };
    for (const [channel, sent, outcome] of [
      [live, tokens[live]!, "requested"],
      [staged, tokens[staged]!, "requested"],
      [live, tokens[staged]!, "token_mismatch"],
      [staged, tokens[live]!, "token_mismatch"],
    ] as const) {
      const r = rig();
      r.dependencies.loadChannelToken.mockImplementation(
        async (_id, requested) => `envelope:${requested}`,
      );
      r.dependencies.decryptToken.mockImplementation((value: string) =>
        value.startsWith("envelope:")
          ? (tokens[value.slice("envelope:".length)] ?? null)
          : null,
      );
      await expectEmpty(
        await r.handle(
          ping({ "x-goog-channel-id": channel, "x-goog-channel-token": sent }),
          publicId,
        ),
        200,
      );
      expect(r.dependencies.loadChannelToken).toHaveBeenCalledWith(
        publicId,
        channel,
      );
      expect(r.logged).toEqual([[outcome, 200]]);
      if (outcome === "requested")
        expect(r.dependencies.requestBookingSync).toHaveBeenCalledWith(
          publicId,
          channel,
        );
      else expect(r.dependencies.requestBookingSync).not.toHaveBeenCalled();
    }
  });

  it("answers 200 for a stale channel and for a sync already pending", async () => {
    for (const [requested, outcome] of [
      ["unknown", "unknown_channel"],
      ["already_pending", "already_pending"],
    ] as const) {
      const r = rig({ requested });
      await expectEmpty(await r.handle(ping(), publicId), 200);
      expect(r.logged).toEqual([[outcome, 200]]);
    }
  });

  it("answers 200 without opening the database for a malformed id or headers", async () => {
    const malformed: Array<[Request, string]> = [
      [ping(), "not-a-uuid"],
      [ping(), "00000000-0000-0000-0000-000000000000"],
      [ping({}, ["x-goog-channel-id"]), publicId],
      [ping({}, ["x-goog-channel-token"]), publicId],
      [ping({}, ["x-goog-resource-state"]), publicId],
      [ping({ "x-goog-resource-state": "deleted" }), publicId],
      [ping({ "x-goog-channel-id": "has space" }), publicId],
      [ping({ "x-goog-channel-id": "c".repeat(65) }), publicId],
      [ping({ "x-goog-channel-token": "t".repeat(257) }), publicId],
      [ping({ "x-goog-message-number": "two" }), publicId],
    ];
    for (const [request, id] of malformed) {
      const r = rig();
      await expectEmpty(await r.handle(request, id), 200);
      expect(r.open).not.toHaveBeenCalled();
      expect(r.logged).toEqual([["malformed", 200]]);
    }
  });

  it("accepts a ping without the optional resource id and message number", async () => {
    const r = rig();
    await expectEmpty(
      await r.handle(
        ping({}, ["x-goog-resource-id", "x-goog-message-number"]),
        publicId,
      ),
      200,
    );
    expect(r.dependencies.requestBookingSync).toHaveBeenCalledOnce();
  });

  it("answers 503 so Google retries when the database fails", async () => {
    for (const options of [{ loadFails: true }, { requestFails: true }]) {
      const r = rig(options);
      await expectEmpty(await r.handle(ping(), publicId), 503);
      expect(r.dependencies.close).toHaveBeenCalledOnce();
      expect(r.logged).toEqual([["unavailable", 503]]);
    }
  });

  it("answers 503 when the runtime is not configured", async () => {
    const r = rig({ openFails: true });
    await expectEmpty(await r.handle(ping(), publicId), 503);
    expect(r.dependencies.loadChannelToken).not.toHaveBeenCalled();
  });

  it("never reads the request body", async () => {
    const r = rig();
    const request = new Request(
      `https://workflows.example.test/api/webhooks/google-calendar/${publicId}`,
      {
        method: "POST",
        body: "x".repeat(1024),
        headers: ping().headers,
      },
    );
    await expectEmpty(await r.handle(request, publicId), 200);
    expect(request.bodyUsed).toBe(false);
  });

  it("compares tokens in constant time over equal-length digests", () => {
    const spy = vi.mocked(timingSafeEqual);
    spy.mockClear();
    expect(googleCalendarChannelTokenMatches(token, token)).toBe(true);
    expect(googleCalendarChannelTokenMatches("short", token)).toBe(false);
    expect(googleCalendarChannelTokenMatches("", token)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(3);
    for (const [a, b] of spy.mock.calls) {
      expect((a as Buffer).byteLength).toBe(32);
      expect((b as Buffer).byteLength).toBe(32);
    }
  });
});
