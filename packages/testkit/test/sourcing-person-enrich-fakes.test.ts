import { describe, expect, it } from "vitest";

import { normalizeSourcingSearchRow } from "@provena/application";

import {
  FakeCrustPersonEnrich,
  linkedInEnrichFakeProfile,
} from "../src/index.ts";

const url = "https://www.linkedin.com/in/jane-doe";
const request = { phase: "profile" as const, profileUrl: url };
const context = { correlationId: "job", deadline: new Date(0) };

describe("FakeCrustPersonEnrich", () => {
  it("answers a matched profile the normalizer accepts, under the asked address", async () => {
    const fake = new FakeCrustPersonEnrich();
    const outcome = await fake.enrich(request, context);

    expect(outcome).toMatchObject({
      metadata: { creditsUsedMilli: 1000 },
      outcome: "accepted",
      value: { matchStatus: "matched" },
    });
    if (
      outcome.outcome !== "accepted" ||
      outcome.value.matchStatus !== "matched"
    ) {
      throw new Error("fixture");
    }
    const normalized = await normalizeSourcingSearchRow(
      outcome.value.personData,
      1,
    );
    expect(normalized).toMatchObject({
      accepted: true,
      row: { linkedinUrl: url },
    });
    expect(fake.requests).toEqual([{ context, request }]);
  });

  it.each(["not_found", "redacted"] as const)(
    "answers %s",
    async (scenario) => {
      const outcome = await new FakeCrustPersonEnrich(scenario).enrich(
        request,
        context,
      );
      expect(outcome).toMatchObject({
        outcome: "accepted",
        value: { matchStatus: scenario, personData: null },
      });
    },
  );

  it("answers an ambiguous timeout with unknown cost", async () => {
    await expect(
      new FakeCrustPersonEnrich("timeout").enrich(request, context),
    ).resolves.toMatchObject({
      errorCode: "provider_timeout",
      metadata: { creditsUsedMilli: null },
      outcome: "ambiguous",
    });
  });

  it("answers an ambiguous identity as a failure", async () => {
    await expect(
      new FakeCrustPersonEnrich("ambiguous_identity").enrich(request, context),
    ).resolves.toMatchObject({
      errorCode: "provider_identity_ambiguous",
      outcome: "failed",
    });
  });

  it("answers a named failure, undispatched only when unconfigured", async () => {
    const unavailable = await new FakeCrustPersonEnrich({
      errorCode: "provider_unavailable",
      kind: "failure",
    }).enrich(request, context);
    const unconfigured = await new FakeCrustPersonEnrich({
      errorCode: "provider_not_configured",
      kind: "failure",
    }).enrich(request, context);

    expect(unavailable).toMatchObject({ dispatched: true, outcome: "failed" });
    expect(unconfigured).toMatchObject({
      dispatched: false,
      outcome: "failed",
    });
  });

  it("throws on the throws scenario", async () => {
    await expect(
      new FakeCrustPersonEnrich("throws").enrich(request, context),
    ).rejects.toThrow("fake enrich failure");
  });

  it("answers one address differently from the default", async () => {
    const fake = new FakeCrustPersonEnrich("matched");
    fake.setScenarioFor(url, "not_found");

    await expect(fake.enrich(request, context)).resolves.toMatchObject({
      value: { matchStatus: "not_found" },
    });
    await expect(
      fake.enrich(
        { phase: "profile", profileUrl: "https://www.linkedin.com/in/other" },
        context,
      ),
    ).resolves.toMatchObject({ value: { matchStatus: "matched" } });
  });

  it("reports a different address for the mismatch scenario and no name for an invalid profile", async () => {
    const mismatch = await new FakeCrustPersonEnrich("mismatch").enrich(
      request,
      context,
    );
    const invalid = await new FakeCrustPersonEnrich("invalid_profile").enrich(
      request,
      context,
    );
    if (
      mismatch.outcome !== "accepted" ||
      mismatch.value.matchStatus !== "matched" ||
      invalid.outcome !== "accepted" ||
      invalid.value.matchStatus !== "matched"
    ) {
      throw new Error("fixture");
    }

    await expect(
      normalizeSourcingSearchRow(mismatch.value.personData, 1),
    ).resolves.toMatchObject({
      accepted: true,
      row: { linkedinUrl: "https://www.linkedin.com/in/someone-else" },
    });
    await expect(
      normalizeSourcingSearchRow(invalid.value.personData, 1),
    ).resolves.toMatchObject({ accepted: false });
  });

  it("answers caller-supplied provider data as given", async () => {
    const personData = linkedInEnrichFakeProfile(url, { extra: true });
    const outcome = await new FakeCrustPersonEnrich({
      kind: "matched",
      personData,
    }).enrich(request, context);

    expect(outcome).toMatchObject({ value: { personData } });
  });
});
