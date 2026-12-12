import { describe, expect, it } from "vitest";

import {
  googleCalendarPingHeadersSchema,
  readGoogleCalendarPingHeaders,
} from "../src/index.js";

const channelId = "00000000-0000-4000-8000-000000000c02";

function headers(values: Record<string, string>) {
  const map = new Map(
    Object.entries(values).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

const valid = {
  "X-Goog-Channel-ID": channelId,
  "X-Goog-Channel-Token": "t".repeat(43),
  "X-Goog-Resource-State": "exists",
  "X-Goog-Resource-ID": "synthetic-resource-1",
  "X-Goog-Message-Number": "7",
};

describe("Google Calendar ping headers", () => {
  it("reads every header Google sends into the ping", () => {
    expect(readGoogleCalendarPingHeaders(headers(valid))).toEqual({
      ok: true,
      ping: {
        channelId,
        channelToken: "t".repeat(43),
        resourceState: "exists",
        resourceId: "synthetic-resource-1",
        messageNumber: "7",
      },
    });
  });

  it("accepts each resource state and leaves the optional headers out", () => {
    for (const state of ["sync", "exists", "not_exists"]) {
      const result = readGoogleCalendarPingHeaders(
        headers({
          "x-goog-channel-id": channelId,
          "x-goog-channel-token": "token",
          "x-goog-resource-state": state,
        }),
      );
      expect(result).toEqual({
        ok: true,
        ping: { channelId, channelToken: "token", resourceState: state },
      });
    }
  });

  it("works with the Fetch Headers a route receives", () => {
    expect(readGoogleCalendarPingHeaders(new Headers(valid)).ok).toBe(true);
  });

  it("refuses a missing or out-of-shape required header", () => {
    for (const [name, value] of [
      ["X-Goog-Channel-ID", ""],
      ["X-Goog-Channel-ID", "c".repeat(65)],
      ["X-Goog-Channel-ID", "has space"],
      ["X-Goog-Channel-ID", "slash/id"],
      ["X-Goog-Channel-Token", ""],
      ["X-Goog-Channel-Token", "t".repeat(257)],
      ["X-Goog-Channel-Token", "with space"],
      ["X-Goog-Resource-State", "deleted"],
      ["X-Goog-Resource-State", "EXISTS"],
      ["X-Goog-Message-Number", "-1"],
      ["X-Goog-Message-Number", "1".repeat(21)],
      ["X-Goog-Resource-ID", "r".repeat(1025)],
    ] as const) {
      expect(
        readGoogleCalendarPingHeaders(headers({ ...valid, [name]: value })),
      ).toEqual({ ok: false });
    }
    for (const name of [
      "X-Goog-Channel-ID",
      "X-Goog-Channel-Token",
      "X-Goog-Resource-State",
    ]) {
      const rest: Record<string, string> = { ...valid };
      delete rest[name];
      expect(readGoogleCalendarPingHeaders(headers(rest))).toEqual({
        ok: false,
      });
    }
  });

  it("keeps the ping closed to keys it does not name", () => {
    expect(
      googleCalendarPingHeadersSchema.safeParse({
        channelId,
        channelToken: "token",
        resourceState: "exists",
        resourceUri: "https://www.googleapis.com/calendar/v3/calendars/primary",
      }).success,
    ).toBe(false);
  });
});
