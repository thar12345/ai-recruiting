import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createBookingSecretCipher,
  isBookingEncryptionKey,
} from "../../src/booking-sync/execution.ts";
import { createBookingOAuthAttempt } from "../../src/booking-sync/ingress.ts";
import {
  legacyCalcomCipherKey,
  legacyCalcomEnvelopes,
} from "../fixtures/calcom/legacy-cipher-envelopes.ts";

const key = () => randomBytes(32).toString("base64");

describe("booking secret cipher", () => {
  it("round-trips a secret and never stores it readable", () => {
    const cipher = createBookingSecretCipher("calcom", [
      { version: 1, key: key() },
    ]);
    expect(cipher.provider).toBe("calcom");
    const envelope = cipher.encrypt("api_key", "cal_live_0123456789abcdef");
    expect(envelope).toMatch(
      /^v1\.1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,8192}$/u,
    );
    expect(envelope).not.toContain("0123456789abcdef");
    expect(cipher.decrypt("api_key", envelope)).toBe(
      "cal_live_0123456789abcdef",
    );
    expect(cipher.encrypt("api_key", "same")).not.toBe(
      cipher.encrypt("api_key", "same"),
    );
  });

  it("refuses another purpose, a tampered body, another key and junk", () => {
    const cipher = createBookingSecretCipher("calcom", [
      { version: 1, key: key() },
    ]);
    const envelope = cipher.encrypt("access_token", "token-value");
    expect(cipher.decrypt("refresh_token", envelope)).toBeNull();
    const last = envelope.at(-1) === "A" ? "B" : "A";
    expect(
      cipher.decrypt("access_token", envelope.slice(0, -1) + last),
    ).toBeNull();
    const other = createBookingSecretCipher("calcom", [
      { version: 1, key: key() },
    ]);
    expect(other.decrypt("access_token", envelope)).toBeNull();
    expect(cipher.decrypt("access_token", "cal_live_plain")).toBeNull();
    expect(
      cipher.decrypt("access_token", envelope.replace("v1.1.", "v1.2.")),
    ).toBeNull();
  });

  it("never opens one provider's envelope under another provider's cipher", () => {
    const shared = key();
    const calcom = createBookingSecretCipher("calcom", [
      { version: 1, key: shared },
    ]);
    const calendly = createBookingSecretCipher("calendly", [
      { version: 1, key: shared },
    ]);
    const google = createBookingSecretCipher("google_calendar", [
      { version: 1, key: shared },
    ]);
    const sealed = calendly.encrypt("refresh_token", "calendly-refresh");
    expect(calendly.decrypt("refresh_token", sealed)).toBe("calendly-refresh");
    expect(calcom.decrypt("refresh_token", sealed)).toBeNull();
    expect(google.decrypt("refresh_token", sealed)).toBeNull();
    expect(
      calendly.decrypt(
        "refresh_token",
        calcom.encrypt("refresh_token", "calcom-refresh"),
      ),
    ).toBeNull();
  });

  it("reads envelopes under a retired key after rotation", () => {
    const old = key();
    const before = createBookingSecretCipher("calcom", [
      { version: 1, key: old },
    ]);
    const envelope = before.encrypt("webhook_secret", "secret");
    const after = createBookingSecretCipher("calcom", [
      { version: 2, key: key() },
      { version: 1, key: old },
    ]);
    expect(after.decrypt("webhook_secret", envelope)).toBe("secret");
    expect(after.encrypt("webhook_secret", "x")).toMatch(/^v1\.2\./u);
  });

  it("rejects a key that is not 32 bytes of base64", () => {
    expect(() =>
      createBookingSecretCipher("calcom", [{ version: 1, key: "short" }]),
    ).toThrow("booking_cipher_key_invalid");
    expect(() =>
      createBookingSecretCipher("calendly", [{ version: 0, key: key() }]),
    ).toThrow("booking_cipher_key_invalid");
    expect(() => createBookingSecretCipher("calcom", [])).toThrow(
      "booking_cipher_key_invalid",
    );
    expect(isBookingEncryptionKey(key())).toBe(true);
    expect(isBookingEncryptionKey(randomBytes(16).toString("base64"))).toBe(
      false,
    );
  });
});

describe("envelopes sealed before the provider-neutral cipher", () => {
  it("still decrypt under the cal.com cipher", () => {
    const cipher = createBookingSecretCipher("calcom", [legacyCalcomCipherKey]);
    expect(legacyCalcomEnvelopes.map((entry) => entry.purpose)).toEqual([
      "api_key",
      "authorization_code",
      "pkce_verifier",
      "access_token",
      "refresh_token",
      "webhook_secret",
    ]);
    for (const { purpose, envelope } of legacyCalcomEnvelopes)
      expect(cipher.decrypt(purpose, envelope)).toBe(
        `fixture-${purpose}-value`,
      );
  });

  it("open under no other provider's cipher with the same key", () => {
    for (const provider of ["calendly", "google_calendar"] as const) {
      const cipher = createBookingSecretCipher(provider, [
        legacyCalcomCipherKey,
      ]);
      for (const { purpose, envelope } of legacyCalcomEnvelopes)
        expect(cipher.decrypt(purpose, envelope)).toBeNull();
    }
  });
});

describe("booking OAuth attempt", () => {
  it("draws a fresh state and verifier each time", () => {
    const first = createBookingOAuthAttempt();
    const second = createBookingOAuthAttempt();
    expect(first.state).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first.state).not.toBe(second.state);
    expect(first.verifier).not.toBe(first.state);
  });
});
