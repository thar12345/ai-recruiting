// @vitest-environment node
import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";

import { calcomSignatureMatches, createCalcomWebhookHandler } from "./handler";

const publicId = "00000000-0000-4000-8000-000000000b01";
const key = randomBytes(32).toString("base64");
const cipher = createBookingSecretCipher("calcom", [{ version: 1, key }]);
const secret = "w".repeat(43);

function body(trigger = "BOOKING_CREATED") {
  return JSON.stringify({
    triggerEvent: trigger,
    createdAt: "2026-11-25T10:00:00.000Z",
    payload: {
      uid: "booking-1",
      title: "Synthetic intro",
      startTime: "2026-12-01T15:00:00.000Z",
      endTime: "2026-12-01T15:30:00.000Z",
      attendees: [{ email: "ada@example.test", name: "Ada Synthetic" }],
      responses: { notes: "private note" },
      metadata: {},
    },
  });
}

const sign = (text: string, using = secret) =>
  createHmac("sha256", using).update(text).digest("hex");

function rig(
  options: {
    envelope?: string | null;
    accepted?: string;
    key?: string | undefined;
  } = {},
) {
  const store = {
    loadBookingWebhookSecret: vi
      .fn()
      .mockResolvedValue(
        options.envelope === undefined
          ? cipher.encrypt("webhook_secret", secret)
          : options.envelope,
      ),
    acceptBookingWebhook: vi
      .fn()
      .mockResolvedValue(options.accepted ?? "accepted"),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const handle = createCalcomWebhookHandler({
    createStore: () => store,
    loadConfig: (() => ({
      workerDatabaseUrl: "postgresql://test-only",
      ...("key" in options
        ? options.key === undefined
          ? {}
          : { calcomTokenEncryptionKey: options.key }
        : { calcomTokenEncryptionKey: key }),
    })) as never,
    now: () => new Date("2026-11-25T10:00:01.000Z"),
    randomId: () => "00000000-0000-4000-8000-000000000b02",
  });
  return { store, handle };
}

const request = (text: string, signature: string | null) =>
  new Request(
    `https://workflows.example.test/api/webhooks/calcom/${publicId}`,
    {
      method: "POST",
      body: text,
      headers: signature === null ? {} : { "x-cal-signature-256": signature },
    },
  );

describe("cal.com webhook route", () => {
  it("verifies the signature before storing a minimized projection", async () => {
    const r = rig();
    const text = body();
    const response = await r.handle(
      request(text, sign(text)),
      publicId.toUpperCase(),
    );
    expect(response.status).toBe(202);
    expect(r.store.loadBookingWebhookSecret).toHaveBeenCalledWith(
      "calcom",
      publicId,
    );
    const [provider, input] = r.store.acceptBookingWebhook.mock.calls[0] ?? [];
    expect(provider).toBe("calcom");
    expect(input).toMatchObject({
      connectionPublicId: publicId,
      eventType: "BOOKING_CREATED",
      booking: { uid: "booking-1", attendeeEmails: ["ada@example.test"] },
    });
    // Stored in the common shape the adapter projects to.
    expect(input.booking).toHaveProperty("declinedAttendeeEmails", []);
    expect(input.booking).toHaveProperty("eventTypeRef");
    expect(input.booking).not.toHaveProperty("eventTypeId");
    expect(input.dedupeKey).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(input)).not.toContain("private note");
    expect(JSON.stringify(input)).not.toContain("Ada Synthetic");
  });

  it("refuses a wrong, missing or foreign signature without parsing or storing", async () => {
    const r = rig();
    const text = body();
    for (const signature of [
      sign(text, "other-secret"),
      null,
      "nothex",
      sign(`${text} `),
    ]) {
      expect((await r.handle(request(text, signature), publicId)).status).toBe(
        401,
      );
    }
    expect(r.store.acceptBookingWebhook).not.toHaveBeenCalled();
  });

  it("refuses an unknown or disconnected connection", async () => {
    const r = rig({ envelope: null });
    const text = body();
    expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
      401,
    );
    expect(
      (await rig().handle(request(text, sign(text)), "not-a-uuid")).status,
    ).toBe(401);
  });

  it("acknowledges a ping and stores nothing", async () => {
    const r = rig();
    const text = JSON.stringify({ triggerEvent: "PING", payload: {} });
    expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
      202,
    );
    expect(r.store.acceptBookingWebhook).not.toHaveBeenCalled();
  });

  it("is unavailable without the encryption key and refuses oversized bodies", async () => {
    const text = body();
    expect(
      (
        await rig({ key: undefined }).handle(
          request(text, sign(text)),
          publicId,
        )
      ).status,
    ).toBe(503);
    const big = "x".repeat(300_000);
    expect((await rig().handle(request(big, sign(big)), publicId)).status).toBe(
      413,
    );
  });

  it("answers 401 when the connection went away between the two reads", async () => {
    const r = rig({ accepted: "connection_not_found" });
    const text = body();
    expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
      401,
    );
  });

  it("matches signatures in constant shape", () => {
    const raw = Buffer.from("abc");
    expect(
      calcomSignatureMatches(
        createHmac("sha256", "s").update(raw).digest("hex"),
        "s",
        raw,
      ),
    ).toBe(true);
    expect(
      calcomSignatureMatches(
        `sha256=${createHmac("sha256", "s").update(raw).digest("hex")}`,
        "s",
        raw,
      ),
    ).toBe(true);
    expect(calcomSignatureMatches("00", "s", raw)).toBe(false);
  });
});
