import { describe, expect, it } from "vitest";

import {
  crustEnforcedCooldownMs,
  readCrustMetadata,
  readCrustReceiptMetadata,
} from "../../src/crust/metadata.ts";
import { crustRateWindowCases } from "./rate-window-cases.ts";

describe("Crust rate-window cooldown", () => {
  it.each(crustRateWindowCases)(
    "enforces a cooldown only when $window",
    ({ status, headers, cooldownMs }) => {
      const metadata = readCrustReceiptMetadata(
        new Headers({ "x-credits-used": "0.030", ...headers }),
        status,
        0,
      );
      expect(metadata.retryAfterMs).toBe(cooldownMs);
      expect(metadata.creditsUsedMilli).toBe(30);
    },
  );

  it("fails closed on a malformed remaining count and adds bounded jitter", () => {
    for (const remaining of ["29.5", "-1", "many"])
      expect(
        readCrustReceiptMetadata(
          new Headers({
            "x-ratelimit-remaining": remaining,
            "x-ratelimit-reset": "60",
          }),
          200,
          250,
        ),
      ).toMatchObject({ rateRemaining: null, retryAfterMs: 60_250 });
  });

  it("reports no cooldown without a reset, even for a spent or refused window", () => {
    expect(
      crustEnforcedCooldownMs({ rateRemaining: 0, retryAfterMs: null }, 200),
    ).toBeNull();
    expect(
      readCrustReceiptMetadata(new Headers(), 429, 0).retryAfterMs,
    ).toBeNull();
  });

  it("leaves the raw Outreach-lane reader reporting every reset", () => {
    // Contact enrichment still reads the reset as reported; moving it to the
    // enforced rule belongs to that lane's owner.
    expect(
      readCrustMetadata(
        new Headers({
          "x-ratelimit-remaining": "29",
          "x-ratelimit-reset": "60",
        }),
        0,
      ),
    ).toMatchObject({ rateRemaining: 29, retryAfterMs: 60_000 });
  });
});
