import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
} from "@provena/application";

import { createCrustCapabilityDiscovery } from "../../src/crust/account.ts";
import {
  crustRateWindowCases,
  type CrustRateWindowCase,
} from "./rate-window-cases.ts";

const apiKey = "synthetic-key";
const zeroJitter = () => 0;

function permissions() {
  const endpoint = (
    path: string,
    effectiveRateLimitRpm: number,
    enabled: readonly string[],
  ) => ({
    path,
    status: "enabled",
    effective_rate_limit_rpm: effectiveRateLimitRpm,
    fields: { enabled: [...enabled], disabled: [] },
  });
  return {
    api_version: "2025-11-01",
    token_limit_rpm: null,
    endpoints: [
      endpoint(
        "/person/search",
        30,
        crustSearchCapabilityFields.map((field) =>
          field === "professional_network.profile_picture_permalink"
            ? "basic_profile.profile_picture_permalink"
            : field,
        ),
      ),
      endpoint("/person/enrich", 15, crustKnownResponseFields),
      endpoint("/person/contact/enrich", 10, crustContactCapabilityFields),
    ],
  };
}

describe("capability discovery rate window", () => {
  async function discover(rateCase: CrustRateWindowCase) {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? new Response(JSON.stringify(permissions()), {
            status: rateCase.status,
            headers: rateCase.headers,
          })
        : new Response(JSON.stringify({ account: { credits: 350 } }));
    });
    const outcome = await createCrustCapabilityDiscovery({
      apiKey,
      fetchApi,
      now: () => clock,
      random: zeroJitter,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "rate-window-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: null,
    });
    return { dispatchedAt, outcome };
  }

  it("reads credits straight after permissions while requests remain", async () => {
    const [open] = crustRateWindowCases;
    const { dispatchedAt, outcome } = await discover(open);
    expect(outcome.outcome).toBe("available");
    expect(outcome.receipts[0]?.metadata.retryAfterMs).toBeNull();
    expect(dispatchedAt).toEqual([0, 0]);
  });

  it.each(crustRateWindowCases.slice(1))(
    "holds the credits read for the reset when $window",
    async (rateCase) => {
      const { dispatchedAt, outcome } = await discover(rateCase);
      // A reset longer than the ten-second deadline refuses the second read.
      expect(outcome).toMatchObject({
        outcome: "failed",
        errorCode: "provider_rate_limited",
      });
      expect(outcome.receipts[0]?.metadata.retryAfterMs).toBe(
        rateCase.cooldownMs,
      );
      expect(dispatchedAt).toEqual([0]);
    },
  );
});
