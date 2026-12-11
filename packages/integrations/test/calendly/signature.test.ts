import { describe, expect, it } from "vitest";

import {
  calendlySignatureToleranceSeconds,
  parseCalendlySignatureHeader,
  verifyCalendlyWebhookSignature,
} from "../../src/calendly/signature.ts";

// Vector computed outside the code under test:
// printf '%s' '1795600800.{"event":"invitee.created"}' \
//   | openssl dgst -sha256 -hmac 'synthetic-signing-key-0001' -hex
const signedAt = 1_795_600_800;
const signedAtDate = new Date("2026-11-25T10:00:00.000Z");
const signingMaterial = "synthetic-signing-key-0001";
const otherMaterial = "synthetic-signing-key-0002";
const body = Buffer.from('{"event":"invitee.created"}', "utf8");
const digest =
  "80b857e745a13ebb70f444535702d03e642bfd5769bb6e1777996e3140032ff1";
// The same timestamp and body under synthetic-signing-key-0002.
const otherDigest =
  "50b94371f8b314cdafe5bd861763d771ac0eda8a9d9b193235c079edc1a8309e";
const header = `t=${signedAt},v1=${digest}`;

const verify = (
  overrides: Partial<Parameters<typeof verifyCalendlyWebhookSignature>[0]>,
) =>
  verifyCalendlyWebhookSignature({
    header,
    signingKey: signingMaterial,
    rawBody: body,
    now: signedAtDate,
    ...overrides,
  });

describe("Calendly webhook signature", () => {
  it("accepts the openssl vector", () => {
    expect(signedAtDate.getTime() / 1000).toBe(signedAt);
    expect(verify({})).toEqual({ ok: true });
    expect(
      verify({ header: `v1=${digest.toUpperCase()}, t=${signedAt}` }),
    ).toEqual({
      ok: true,
    });
  });

  it("accepts skew up to five minutes either way and no further", () => {
    const at = (seconds: number) => new Date((signedAt + seconds) * 1000);
    expect(calendlySignatureToleranceSeconds).toBe(300);
    expect(verify({ now: at(300) })).toEqual({ ok: true });
    expect(verify({ now: at(-300) })).toEqual({ ok: true });
    expect(verify({ now: at(301) })).toEqual({ ok: false, reason: "stale" });
    expect(verify({ now: at(-301) })).toEqual({ ok: false, reason: "stale" });
    expect(verify({ now: new Date(Number.NaN) })).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  it("refuses another key, another body or another timestamp", () => {
    expect(verify({ signingKey: otherMaterial })).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(
      verify({
        signingKey: otherMaterial,
        header: `t=${signedAt},v1=${otherDigest}`,
      }),
    ).toEqual({ ok: true });
    expect(verify({ rawBody: Buffer.from(`${body.toString()} `) })).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(verify({ header: `t=${signedAt + 1},v1=${digest}` })).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it.each([
    ["absent", null],
    ["empty", ""],
    ["missing t", `v1=${digest}`],
    ["missing v1", `t=${signedAt}`],
    ["duplicate t", `t=${signedAt},t=${signedAt},v1=${digest}`],
    ["duplicate v1", `t=${signedAt},v1=${digest},v1=${digest}`],
    ["non-hex v1", `t=${signedAt},v1=${"z".repeat(64)}`],
    ["short v1", `t=${signedAt},v1=${digest.slice(2)}`],
    ["non-numeric t", `t=soon,v1=${digest}`],
    ["leading-zero t", `t=0${signedAt},v1=${digest}`],
    ["a bare part", `t=${signedAt},v1=${digest},junk`],
    ["an empty part", `t=${signedAt},,v1=${digest}`],
    ["the cal.com form", `sha256=${digest}`],
    ["an over-long header", `t=${signedAt},v1=${digest},x=${"a".repeat(600)}`],
  ])("refuses a header that is %s", (_, value) => {
    expect(verify({ header: value })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("ignores a well-formed scheme it does not know", () => {
    expect(verify({ header: `t=${signedAt},v0=abc,v1=${digest}` })).toEqual({
      ok: true,
    });
    expect(parseCalendlySignatureHeader(header)).toEqual({
      timestamp: signedAt,
      digest: Buffer.from(digest, "hex"),
    });
  });
});
