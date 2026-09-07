import { expect, it } from "vitest";
import { unavailableContactEnrichment } from "../src/index.ts";

it("keeps unavailable enrichment a non-dispatched failure with unknown cost", async () => {
  expect(
    await unavailableContactEnrichment.enrich(
      { profileUrl: "https://linkedin.com/in/synthetic" },
      { correlationId: "synthetic", deadline: new Date() },
    ),
  ).toEqual({
    outcome: "failed",
    errorCode: "provider_not_configured",
    dispatched: false,
    metadata: {
      creditsUsed: null,
      requestId: null,
      retryAfterMs: null,
      rateRemaining: null,
    },
  });
});
