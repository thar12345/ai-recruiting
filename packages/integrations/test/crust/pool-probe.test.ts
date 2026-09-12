import { describe, expect, it, vi } from "vitest";
import { unavailableStrategyPoolProbe } from "@provena/application";
import {
  strategyCrustdataGoldenVectors,
  strategyPoolProbeWireRequestSchema,
} from "@provena/contracts";
import {
  createCrustStrategyPoolProbe,
  parseCrustPoolProbeRequest,
} from "../../src/crust/pool-probe.ts";

vi.mock("server-only", () => ({}));

const filters = strategyCrustdataGoldenVectors[0]?.expected;
if (!filters) throw new Error("Expected a Strategy conformance vector");
const request = strategyPoolProbeWireRequestSchema.parse({
  fields: ["crustdata_person_id"],
  filters,
  limit: 1,
  sorts: [{ field: "crustdata_person_id", order: "asc" }],
});

function adapter(
  body: unknown,
  headers: Record<string, string> = { "x-credits-used": "0.030" },
  init: ResponseInit = {},
) {
  const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      ...init,
      headers: { "content-type": "application/json", ...headers },
    }),
  );
  return {
    fetchApi,
    probe: createCrustStrategyPoolProbe({ apiKey: "synthetic-key", fetchApi }),
  };
}

describe("Crust Strategy pool-size probe", () => {
  it("sends exactly one closed limit-1 identity request and keeps only the total", async () => {
    const { fetchApi, probe } = adapter({
      profiles: [
        {
          crustdata_person_id: 42,
          basic_profile: { name: "PRIVATE_PERSON_NAME" },
        },
      ],
      total_count: 4_210,
      next_cursor: "private-cursor",
    });
    const observation = await probe.probe(request);
    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.crustdata.com/person/search");
    expect(JSON.parse(String(init?.body))).toEqual(request);
    expect(observation).toEqual({
      providerDispatched: true,
      providerOutcome: "accepted",
      totalCount: 4_210,
      creditsUsedMilli: 30,
      usageOutcome: "known",
      providerRequestId: null,
      providerErrorCode: null,
      retryAfterMs: null,
    });
    expect(JSON.stringify(observation)).not.toMatch(
      /PRIVATE_PERSON_NAME|private-cursor/u,
    );
  });

  it.each([
    { ...request, limit: 2 },
    { ...request, fields: ["crustdata_person_id", "basic_profile.name"] },
    { ...request, post_processing: { exclude_profiles: [] } },
    {
      ...request,
      sorts: [{ field: "metadata.updated_at", order: "desc" }],
    },
  ])("refuses a widened request before dispatch %#", async (widened) => {
    expect(parseCrustPoolProbeRequest(widened).ok).toBe(false);
    const { fetchApi, probe } = adapter({ profiles: [], total_count: 0 });
    const observation = await probe.probe(widened as never);
    expect(observation).toMatchObject({
      providerDispatched: false,
      usageOutcome: "not_dispatched",
      providerErrorCode: "provider_invalid_request",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("treats a missing total as a billed failure rather than a zero pool", async () => {
    const { probe } = adapter({ profiles: [] });
    expect(await probe.probe(request)).toMatchObject({
      providerDispatched: true,
      providerOutcome: "failed",
      totalCount: null,
      creditsUsedMilli: 30,
      providerErrorCode: "provider_response_malformed",
    });
  });

  it("reports the rate-window reset as a cooldown only once the window is spent", async () => {
    // The live account answers every Search with the window reset, here
    // with 29 of 30 requests left; that is not a request to pause.
    const open = adapter(
      { profiles: [], total_count: 24_629 },
      {
        "x-credits-used": "0.030",
        "x-ratelimit-limit": "30",
        "x-ratelimit-remaining": "29",
        "x-ratelimit-reset": "60",
      },
    );
    expect(await open.probe.probe(request)).toMatchObject({
      providerOutcome: "accepted",
      retryAfterMs: null,
    });
    const spent = adapter(
      { profiles: [], total_count: 24_629 },
      {
        "x-credits-used": "0.030",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": "60",
      },
    );
    expect(
      (await spent.probe.probe(request)).retryAfterMs,
    ).toBeGreaterThanOrEqual(60_000);
    const unreported = adapter(
      { profiles: [], total_count: 24_629 },
      { "x-credits-used": "0.030", "x-ratelimit-reset": "60" },
    );
    expect(
      (await unreported.probe.probe(request)).retryAfterMs,
    ).toBeGreaterThanOrEqual(60_000);
  });

  it("retains throttling and unknown dispatch without a retry", async () => {
    const throttled = adapter(
      null,
      { "x-ratelimit-reset": "30", "x-ratelimit-remaining": "5" },
      { status: 429 },
    );
    const refused = await throttled.probe.probe(request);
    expect(refused).toMatchObject({
      providerDispatched: true,
      providerOutcome: "failed",
      providerErrorCode: "provider_rate_limited",
    });
    expect(refused.retryAfterMs).toBeGreaterThanOrEqual(30_000);
    expect(throttled.fetchApi).toHaveBeenCalledOnce();

    const fetchApi = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("private-network-detail"));
    const probe = createCrustStrategyPoolProbe({
      apiKey: "synthetic-key",
      fetchApi,
    });
    const observation = await probe.probe(request);
    expect(observation).toMatchObject({
      providerDispatched: true,
      providerOutcome: "ambiguous",
      usageOutcome: "unknown",
      creditsUsedMilli: null,
    });
    expect(fetchApi).toHaveBeenCalledOnce();
    expect(JSON.stringify(observation)).not.toContain("private-network-detail");
  });

  it("selects the unavailable port without a key", () => {
    expect(
      createCrustStrategyPoolProbe({ apiKey: null, fetchApi: vi.fn() }),
    ).toBe(unavailableStrategyPoolProbe);
  });
});
