// @vitest-environment node
import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";

import {
  calendlyWebhookDependencies,
  createCalendlyWebhookHandler,
  type CalendlyWebhookTarget,
} from "./handler";

const publicId = "00000000-0000-4000-8000-000000000c01";
const creator = "https://api.calendly.com/users/SYNTHUSER0000001";
const signingMaterial = "synthetic-signing-key-0001";
const envelope = "v1.1.synthetic-envelope";
const invitee =
  "https://api.calendly.com/scheduled_events/SYNTHEVENT000001/invitees/SYNTHINVITEE0001";
const signedAt = 1_795_600_800;
const now = new Date("2026-11-25T10:00:01.000Z");

// A delivery shaped like Calendly's, with the personal fields Provena drops.
const validBody =
  '{"created_at":"2026-11-25T10:00:00.000000Z","created_by":"https://api.calendly.com/users/SYNTHUSER0000001","event":"invitee.created","payload":{"email":"Ada.Synthetic@Example.test","name":"Ada Synthetic","questions_and_answers":[{"question":"Anything we should know?","answer":"Synthetic private answer"}],"old_invitee":null,"new_invitee":null,"rescheduled":false,"scheduled_event":{"start_time":"2026-12-01T15:00:00.000000Z","end_time":"2026-12-01T15:30:00.000000Z","event_type":"https://api.calendly.com/event_types/SYNTHTYPE0000001","event_guests":[{"email":"guest@example.test"}],"location":{"join_url":"https://calendly.com/events/synthetic-join"}},"status":"active","text_reminder_number":"+15555550100","tracking":{"utm_content":"AbCdEfGhIjKlMnOpQrStUv"},"updated_at":"2026-11-25T09:59:59.000000Z","uri":"https://api.calendly.com/scheduled_events/SYNTHEVENT000001/invitees/SYNTHINVITEE0001"}}';
// printf '%s' "1795600800.<validBody>" \
//   | openssl dgst -sha256 -hmac 'synthetic-signing-key-0001' -hex
const validSignature = `t=${signedAt},v1=6d732937cea29c7ea088cbb0c506684be1a1b7cd9899bdcf6cb0fb0e13bf9bd1`;

const sign = (text: string, at = signedAt, key = signingMaterial) =>
  `t=${at},v1=${createHmac("sha256", key).update(`${at}.${text}`).digest("hex")}`;

function deliveryWith(changes: Record<string, unknown>) {
  return JSON.stringify({ ...JSON.parse(validBody), ...changes });
}

function rig(
  options: {
    target?: CalendlyWebhookTarget | Error;
    accepted?: string;
    decrypted?: string | null;
  } = {},
) {
  const target = options.target ?? {
    outcome: "live",
    connectionId: "00000000-0000-4000-8000-000000000c02",
    secretEnvelope: envelope,
    subscriptionCreator: creator,
  };
  const store = {
    loadTarget: vi.fn(async () => {
      if (target instanceof Error) throw target;
      return target;
    }),
    accept: vi.fn().mockResolvedValue(options.accepted ?? "accepted"),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const decryptSigningKey = vi.fn(() =>
    options.decrypted === undefined ? signingMaterial : options.decrypted,
  );
  const handle = createCalendlyWebhookHandler({
    openStore: () => store,
    decryptSigningKey,
    now: () => now,
    randomId: () => "00000000-0000-4000-8000-000000000c03",
  });
  return { store, decryptSigningKey, handle };
}

const request = (text: string, signature: string | null) =>
  new Request(
    `https://workflows.example.test/api/webhooks/calendly/${publicId}`,
    {
      method: "POST",
      body: text,
      headers: {
        "content-type": "application/json",
        ...(signature === null
          ? {}
          : { "calendly-webhook-signature": signature }),
      },
    },
  );

describe("Calendly webhook route", () => {
  it("verifies the signature and stores only the minimized booking", async () => {
    const r = rig();
    const response = await r.handle(
      request(validBody, validSignature),
      publicId.toUpperCase(),
    );
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(r.store.loadTarget).toHaveBeenCalledWith(publicId);
    expect(r.decryptSigningKey).toHaveBeenCalledWith(envelope);
    const [input] = r.store.accept.mock.calls[0] ?? [];
    expect(input).toStrictEqual({
      connectionPublicId: publicId,
      eventType: "invitee.created",
      payload: {
        uid: invitee,
        previousUid: null,
        successorUid: null,
        status: "accepted",
        startAt: "2026-12-01T15:00:00.000000Z",
        endAt: "2026-12-01T15:30:00.000000Z",
        eventTypeRef: "https://api.calendly.com/event_types/SYNTHTYPE0000001",
        attendeeEmails: ["ada.synthetic@example.test"],
        declinedAttendeeEmails: [],
        provenaRef: "AbCdEfGhIjKlMnOpQrStUv",
        providerUpdatedAt: "2026-11-25T09:59:59.000000Z",
      },
      payloadSha256: createHash("sha256")
        .update(JSON.stringify(input.payload))
        .digest("hex"),
      dedupeKey: createHash("sha256")
        .update(`invitee.created\u0000${invitee}`)
        .digest("hex"),
      authenticatedAt: now,
      receivedAt: now,
      correlationId: "00000000-0000-4000-8000-000000000c03",
    });
    const stored = JSON.stringify(input);
    for (const value of [
      "Ada Synthetic",
      "Synthetic private answer",
      "guest@example.test",
      "+15555550100",
      "synthetic-join",
    ])
      expect(stored).not.toContain(value);
    expect(r.store.close).toHaveBeenCalledOnce();
  });

  it("refuses a wrong, missing, malformed or foreign signature before parsing", async () => {
    const r = rig();
    for (const signature of [
      sign(validBody, signedAt, "synthetic-signing-key-0002"),
      sign(`${validBody} `),
      null,
      "t=1795600800",
      `sha256=${"a".repeat(64)}`,
    ])
      expect(
        (await r.handle(request(validBody, signature), publicId)).status,
      ).toBe(401);
    expect(r.store.accept).not.toHaveBeenCalled();
  });

  it("refuses a signature more than five minutes old or ahead", async () => {
    const r = rig();
    for (const at of [signedAt - 301, signedAt + 302])
      expect(
        (await r.handle(request(validBody, sign(validBody, at)), publicId))
          .status,
      ).toBe(401);
    expect(r.store.accept).not.toHaveBeenCalled();
  });

  it("refuses a delivery from anyone but the subscription's creator", async () => {
    const text = deliveryWith({
      created_by: "https://api.calendly.com/users/SYNTHUSER0000002",
    });
    const r = rig();
    expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
      401,
    );
    const noCreator = rig({
      target: {
        outcome: "live",
        connectionId: "00000000-0000-4000-8000-000000000c02",
        secretEnvelope: envelope,
        subscriptionCreator: null,
      },
    });
    expect(
      (await noCreator.handle(request(validBody, validSignature), publicId))
        .status,
    ).toBe(401);
    expect(r.store.accept).not.toHaveBeenCalled();
    expect(noCreator.store.accept).not.toHaveBeenCalled();
  });

  it("fails closed when the signing key does not decrypt", async () => {
    const r = rig({ decrypted: null });
    expect(
      (await r.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(401);
    expect(r.store.accept).not.toHaveBeenCalled();
  });

  it("refuses an oversized body before looking up the connection", async () => {
    const r = rig();
    const big = "x".repeat(300_000);
    expect((await r.handle(request(big, sign(big)), publicId)).status).toBe(
      413,
    );
    expect(r.store.loadTarget).not.toHaveBeenCalled();
  });

  it("answers 410 only for a connection known to be gone", async () => {
    const gone = rig({ target: { outcome: "gone" } });
    expect(
      (await gone.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(410);
    expect(gone.decryptSigningKey).not.toHaveBeenCalled();
    const unknown = rig({ target: { outcome: "unknown" } });
    expect(
      (await unknown.handle(request(validBody, validSignature), publicId))
        .status,
    ).toBe(401);
    expect(
      (await rig().handle(request(validBody, validSignature), "not-a-uuid"))
        .status,
    ).toBe(401);
  });

  it("answers 503 when the lookup or the store fails", async () => {
    const r = rig({ target: new Error("lookup failed") });
    expect(
      (await r.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(503);
    expect(r.store.close).toHaveBeenCalledOnce();
    const failingAccept = rig();
    failingAccept.store.accept.mockRejectedValue(new Error("insert failed"));
    expect(
      (await failingAccept.handle(request(validBody, validSignature), publicId))
        .status,
    ).toBe(503);
    const noStore = createCalendlyWebhookHandler({
      openStore: () => {
        throw new Error("unavailable");
      },
      decryptSigningKey: () => signingMaterial,
      now: () => now,
      randomId: () => "id",
    });
    expect(
      (await noStore(request(validBody, validSignature), publicId)).status,
    ).toBe(503);
  });

  it("acknowledges a duplicate delivery", async () => {
    const r = rig({ accepted: "duplicate" });
    expect(
      (await r.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(202);
    expect(r.store.accept).toHaveBeenCalledOnce();
  });

  it("acknowledges an event Provena did not subscribe to and stores nothing", async () => {
    const r = rig();
    const text = deliveryWith({ event: "invitee_no_show.created" });
    expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
      202,
    );
    expect(r.store.accept).not.toHaveBeenCalled();
  });

  it("refuses malformed JSON, a bad envelope or a bad invitee after a valid signature", async () => {
    const r = rig();
    for (const text of [
      "{not json",
      Buffer.from([0xff, 0xfe]).toString("latin1"),
      JSON.stringify({ event: "invitee.created" }),
      deliveryWith({ payload: { uri: "https://api.calendly.com/users/X" } }),
    ])
      expect((await r.handle(request(text, sign(text)), publicId)).status).toBe(
        400,
      );
    expect(r.store.accept).not.toHaveBeenCalled();
  });

  it("answers 401 when the connection went away between the two reads", async () => {
    const r = rig({ accepted: "connection_not_found" });
    expect(
      (await r.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(401);
  });
});

describe("Calendly webhook route wiring", () => {
  const key = randomBytes(32).toString("base64");
  const cipher = createBookingSecretCipher("calendly", [{ version: 1, key }]);

  function wired(
    options: {
      config?: Record<string, unknown> | Error;
      secretEnvelope?: string;
    } = {},
  ) {
    const database = {
      loadBookingWebhookTarget: vi.fn().mockResolvedValue({
        outcome: "live",
        connectionId: "00000000-0000-4000-8000-000000000c02",
        secretEnvelope:
          options.secretEnvelope ??
          cipher.encrypt("webhook_secret", signingMaterial),
        subscriptionCreator: creator,
      }),
      acceptBookingWebhook: vi.fn().mockResolvedValue("accepted"),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const createStore = vi.fn(() => database);
    const config = options.config ?? {
      workerDatabaseUrl: "postgresql://test-only",
      calendlyTokenEncryptionKey: key,
    };
    const handle = createCalendlyWebhookHandler(
      calendlyWebhookDependencies({
        loadConfig: (() => {
          if (config instanceof Error) throw config;
          return config;
        }) as never,
        createStore,
        now: () => new Date(signedAt * 1000),
        randomId: () => "00000000-0000-4000-8000-000000000c03",
      }),
    );
    return { database, createStore, handle };
  }

  it("reads the Calendly target and stores the projection through the worker doors", async () => {
    const w = wired();
    const response = await w.handle(
      request(validBody, validSignature),
      publicId,
    );
    expect(response.status).toBe(202);
    expect(w.createStore).toHaveBeenCalledWith("postgresql://test-only");
    expect(w.database.loadBookingWebhookTarget).toHaveBeenCalledWith(
      "calendly",
      publicId,
    );
    const [provider, input] =
      w.database.acceptBookingWebhook.mock.calls[0] ?? [];
    expect(provider).toBe("calendly");
    expect(input).not.toHaveProperty("payload");
    expect(input).toMatchObject({
      connectionPublicId: publicId,
      eventType: "invitee.created",
      booking: { uid: invitee, attendeeEmails: ["ada.synthetic@example.test"] },
    });
    expect(w.database.close).toHaveBeenCalledOnce();
  });

  it("answers 503 without the Calendly key or a loadable configuration", async () => {
    for (const config of [
      {
        workerDatabaseUrl: "postgresql://test-only",
        calcomTokenEncryptionKey: key,
      },
      new Error("config"),
    ]) {
      const w = wired({ config });
      const response = await w.handle(
        request(validBody, validSignature),
        publicId,
      );
      expect(response.status).toBe(503);
      expect(w.createStore).not.toHaveBeenCalled();
    }
  });

  it("refuses a signing key sealed under another provider's cipher", async () => {
    const calcom = createBookingSecretCipher("calcom", [{ version: 1, key }]);
    const w = wired({
      secretEnvelope: calcom.encrypt("webhook_secret", signingMaterial),
    });
    expect(
      (await w.handle(request(validBody, validSignature), publicId)).status,
    ).toBe(401);
    expect(w.database.acceptBookingWebhook).not.toHaveBeenCalled();
  });
});
