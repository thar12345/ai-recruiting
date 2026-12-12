import type { BookingSecretPurpose } from "@provena/application";

/**
 * Synthetic, recorded 2026-12-10: envelopes sealed by the cal.com-only cipher
 * (`createCalcomSecretCipher`) before it became the provider-neutral booking
 * cipher. Stored cal.com credentials were sealed the same way, so every one of
 * these must keep decrypting unchanged. The key is 32 bytes of 0x07 at
 * version 1, a test value that has never protected a real credential; each
 * envelope opens to `fixture-<purpose>-value`. This proves only the envelope
 * format and additional data; it says nothing about any deployed key.
 */
export const legacyCalcomCipherKey = Object.freeze({
  version: 1,
  key: Buffer.alloc(32, 0x07).toString("base64"),
});

export const legacyCalcomEnvelopes: readonly Readonly<{
  purpose: BookingSecretPurpose;
  envelope: string;
}>[] = Object.freeze([
  {
    purpose: "api_key",
    envelope:
      "v1.1.2apyrJ77l5UZv0yc.y9mB2ugIaM89hc9BQX9j5JrzRvX2azGsgW0d47whZeC07oHHAQ",
  },
  {
    purpose: "authorization_code",
    envelope:
      "v1.1.WaRceyTacL2GDDCk.kOI_99bCtQJqEKpKtpMKdwmZMViGKmEE6D_Ig5_d56J9HICfd__cPrLdDuMMtMd-",
  },
  {
    purpose: "pkce_verifier",
    envelope:
      "v1.1.Yp9IHtoIgbAFp7_k.cg7o4euAkt0i_Ib0jLcYFugtcIp2GSNmq0iQG_kCIphef5tFmyBlNjn2Jg",
  },
  {
    purpose: "access_token",
    envelope:
      "v1.1.M2G2mmERI00YwZf2.-nDMEh-npz7zKWgx2dj7_q5x_8yOE2ItC0YLFQubPuj-9RxmDOMpPymN",
  },
  {
    purpose: "refresh_token",
    envelope:
      "v1.1.B8oJ35PNS3ASLC3A.rusyPP8_oe2HszSIgN-laq0_Np3w0QGXfoGJtazYkwyzdUxtIYdY4r5bAg",
  },
  {
    purpose: "webhook_secret",
    envelope:
      "v1.1.XTg1QVNbQShtQj5t.aKp-YZtzfih0Vmj7uEsPOZDhua1GEnZILRaUATbF7bFqO_OOK8BDsjBCEhk",
  },
]);
