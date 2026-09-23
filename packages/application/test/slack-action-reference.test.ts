import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { signActionReference, verifyActionReference } from "../src/index.ts";

const secret = "synthetic-signing-secret";
const submissionId = "5f0c2a8e-0000-4000-8000-000000000042";
const nonce = "n0nce_Abc-123";
const expiresAt = new Date("2026-09-22T12:00:00.000Z");
const before = new Date("2026-09-22T11:59:59.999Z");
const claims = { submissionId, nonce, expiresAt };

function base64UrlToText(reference: string): string {
  return Buffer.from(reference, "base64url").toString("utf8");
}

function textToBase64Url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

describe("signActionReference", () => {
  it("signs the documented string and encodes it without padding", async () => {
    const reference = await signActionReference(claims, secret);
    const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000);
    const tag = createHmac("sha256", secret)
      .update(`${submissionId}.${nonce}.${expiresAtSeconds}`)
      .digest("hex");

    expect(reference).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(base64UrlToText(reference)).toBe(
      `${submissionId}.${nonce}.${expiresAtSeconds}.${tag}`,
    );
  });

  it("floors a sub-second expiry to whole seconds", async () => {
    const reference = await signActionReference(
      { ...claims, expiresAt: new Date("2026-09-22T12:00:00.999Z") },
      secret,
    );

    expect(base64UrlToText(reference).split(".")[2]).toBe(
      String(Math.floor(expiresAt.getTime() / 1000)),
    );
  });

  it.each([
    [{ ...claims, submissionId: "" }],
    [{ ...claims, nonce: "" }],
    [{ ...claims, submissionId: "a.b" }],
    [{ ...claims, nonce: "a.b" }],
    [{ ...claims, expiresAt: new Date(Number.NaN) }],
  ])("refuses to sign %j as a programming error", async (input) => {
    await expect(signActionReference(input, secret)).rejects.toThrow(
      RangeError,
    );
  });

  it("refuses an empty secret", async () => {
    await expect(signActionReference(claims, "")).rejects.toThrow(RangeError);
  });
});

describe("verifyActionReference", () => {
  it("accepts its own signature before the expiry", async () => {
    const reference = await signActionReference(claims, secret);

    expect(
      await verifyActionReference(reference, secret, before),
    ).toStrictEqual({
      ok: true,
      submissionId,
      nonce,
    });
  });

  it("expires at the second itself, and after", async () => {
    const reference = await signActionReference(claims, secret);

    expect(
      await verifyActionReference(reference, secret, expiresAt),
    ).toStrictEqual({
      ok: false,
      reason: "expired",
    });
    expect(
      await verifyActionReference(
        reference,
        secret,
        new Date("2026-09-23T00:00:00.000Z"),
      ),
    ).toStrictEqual({ ok: false, reason: "expired" });
  });

  it("rejects another secret's signature", async () => {
    const reference = await signActionReference(claims, secret);

    expect(
      await verifyActionReference(reference, "other-secret", before),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
    expect(await verifyActionReference(reference, "", before)).toStrictEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a reference whose claims were edited after signing", async () => {
    const reference = await signActionReference(claims, secret);
    const [id, n, exp, tag] = base64UrlToText(reference).split(".");
    const later = String(Number(exp) + 3_600);
    const otherSubmission = "5f0c2a8e-0000-4000-8000-000000000043";

    expect(
      await verifyActionReference(
        textToBase64Url(`${id}.${n}.${later}.${tag}`),
        secret,
        before,
      ),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
    expect(
      await verifyActionReference(
        textToBase64Url(`${otherSubmission}.${n}.${exp}.${tag}`),
        secret,
        before,
      ),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
    expect(
      await verifyActionReference(
        textToBase64Url(`${id}.${n}x.${exp}.${tag}`),
        secret,
        before,
      ),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
  });

  it("reports a forged reference as bad_signature even when it is also expired", async () => {
    const reference = await signActionReference(claims, secret);

    expect(
      await verifyActionReference(
        reference,
        "other-secret",
        new Date("2027-01-01"),
      ),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a tag of the right shape and wrong value in every byte", async () => {
    const reference = await signActionReference(claims, secret);
    const [id, n, exp, tag] = base64UrlToText(reference).split(".");
    const flipped = Array.from(tag ?? "", (character) =>
      character === "0" ? "1" : "0",
    ).join("");

    expect(
      await verifyActionReference(
        textToBase64Url(`${id}.${n}.${exp}.${flipped}`),
        secret,
        before,
      ),
    ).toStrictEqual({ ok: false, reason: "bad_signature" });
  });

  it.each([
    ["", "empty"],
    ["not base64url!", "characters outside the alphabet"],
    ["QUJD=", "padding"],
    ["A", "a dangling sextet"],
    ["QUJDRA", "one that decodes but has no separators"],
    [textToBase64Url("a.b.c"), "too few parts"],
    [textToBase64Url("a.b.c.d.e"), "too many parts"],
    [
      textToBase64Url(`.${nonce}.1.${"0".repeat(64)}`),
      "an empty submission id",
    ],
    [textToBase64Url(`${submissionId}..1.${"0".repeat(64)}`), "an empty nonce"],
    [
      textToBase64Url(`${submissionId}.${nonce}.abc.${"0".repeat(64)}`),
      "a non-numeric expiry",
    ],
    [
      textToBase64Url(`${submissionId}.${nonce}.-1.${"0".repeat(64)}`),
      "a negative expiry",
    ],
    [
      textToBase64Url(`${submissionId}.${nonce}.01.${"0".repeat(64)}`),
      "a zero-padded expiry",
    ],
    [
      textToBase64Url(`${submissionId}.${nonce}.1.${"0".repeat(63)}`),
      "a short tag",
    ],
    [
      textToBase64Url(`${submissionId}.${nonce}.1.${"g".repeat(64)}`),
      "a non-hex tag",
    ],
    [
      textToBase64Url(`${submissionId}.${nonce}.1.${"A".repeat(64)}`),
      "an upper-case tag",
    ],
    [
      Buffer.from([0xff, 0xfe, 0x2e, 0x2e, 0x2e]).toString("base64url"),
      "invalid UTF-8",
    ],
  ])("rejects %s (%s) as malformed", async (reference) => {
    expect(
      await verifyActionReference(reference, secret, before),
    ).toStrictEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("round-trips across many claims and never confuses two", async () => {
    const references = new Map<
      string,
      { submissionId: string; nonce: string }
    >();
    for (let index = 0; index < 40; index += 1) {
      const own = {
        submissionId: `5f0c2a8e-0000-4000-8000-${String(index).padStart(12, "0")}`,
        nonce: `nonce-${index}`,
        expiresAt,
      };
      references.set(await signActionReference(own, secret), own);
    }

    expect(references.size).toBe(40);
    for (const [reference, own] of references) {
      expect(
        await verifyActionReference(reference, secret, before),
      ).toStrictEqual({
        ok: true,
        submissionId: own.submissionId,
        nonce: own.nonce,
      });
    }
  });
});
