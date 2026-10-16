import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCrustAccountDiscovery,
  createCrustContactEnrichment,
} from "../../src/outreach/crust/index.ts";
import { parseCrustAccountPermissions } from "../../src/outreach/crust/account-contract.ts";
import {
  crustRateWindowCases,
  type CrustRateWindowCase,
} from "../crust/rate-window-cases.ts";

vi.mock("server-only", () => ({}));
afterEach(() => vi.useRealTimers());

const email = "contact.personal_emails.email";
const status = "contact.personal_emails.status";
function endpoint() {
  return {
    path: "/person/contact/enrich",
    category: "Person",
    status: "enabled",
    effective_rate_limit_rpm: 15,
    fields: {
      enabled: [email, status, "contact.personal_emails.last_updated"],
      disabled: ["contact.business_emails.email"],
    },
  };
}
function permissions() {
  return {
    api_version: "2025-11-01",
    token_limit_rpm: null,
    endpoints: [endpoint()],
  };
}
const context = () => ({
  correlationId: "synthetic-discovery",
  deadline: new Date(Date.now() + 30_000),
  tokenLimitRpm: null,
});
const response = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(body), { status, headers });
function setup(
  first: Response = response(permissions()),
  second: Response = response({ account: { credits: 350.25 } }),
) {
  const fetchApi = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  return {
    fetchApi,
    port: createCrustAccountDiscovery({
      apiKey: "synthetic-crust-key",
      fetchApi,
      random: () => 0,
    }),
  };
}

describe("strict account permissions", () => {
  it("requires the two exact leaf grants and preserves limits without raising policy", () => {
    expect(parseCrustAccountPermissions(permissions())).toEqual({
      ok: true,
      value: {
        personalEmailGranted: true,
        personalEmailStatusGranted: true,
        effectiveRateLimitRpm: 15,
        tokenLimitRpm: null,
      },
    });
    expect(
      parseCrustAccountPermissions({
        ...permissions(),
        token_limit_rpm: 4,
        endpoints: [{ ...endpoint(), effective_rate_limit_rpm: 0 }],
      }),
    ).toMatchObject({
      ok: true,
      value: { effectiveRateLimitRpm: 0, tokenLimitRpm: 4 },
    });
  });

  it.each(
    [
      [],
      [{ ...endpoint(), path: "/person/enrich" }],
      [{ ...endpoint(), status: "disabled" }],
      [{ ...endpoint(), fields: undefined }],
      [{ ...endpoint(), fields: { enabled: [email], disabled: [] } }],
      [{ ...endpoint(), fields: { enabled: [status], disabled: [] } }],
      [
        {
          ...endpoint(),
          fields: { enabled: ["contact.personal_emails"], disabled: [] },
        },
      ],
      [
        {
          ...endpoint(),
          fields: { enabled: [email, status], disabled: [status] },
        },
      ],
      [
        {
          ...endpoint(),
          fields: { enabled: [email, status], disabled: ["contact"] },
        },
      ],
    ].map((endpoints) => ({ endpoints })),
  )(
    "fails closed for absent/disabled/contradictory access %#",
    ({ endpoints }) => {
      expect(
        parseCrustAccountPermissions({ ...permissions(), endpoints }),
      ).toEqual({ ok: false, errorCode: "provider_not_entitled" });
    },
  );

  it.each([
    {},
    [],
    { ...permissions(), api_version: "unreviewed" },
    { ...permissions(), token_limit_rpm: "15" },
    { ...permissions(), endpoints: [endpoint(), endpoint()] },
    { ...permissions(), endpoints: [{ ...endpoint(), status: true }] },
    {
      ...permissions(),
      endpoints: [{ ...endpoint(), effective_rate_limit_rpm: -1 }],
    },
    {
      ...permissions(),
      endpoints: [
        {
          ...endpoint(),
          fields: { enabled: [email, status], disabled: "none" },
        },
      ],
    },
  ])("refuses a malformed discovery envelope %#", (body) => {
    expect(parseCrustAccountPermissions(body)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });
});

describe("free Crust account transport", () => {
  it.each(["discovery", "contact"])(
    "cancels unfinished %s consumption when UTF-8 decoding fails",
    async (kind) => {
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([0xff]));
          // Remain open: failing decoding must cancel this provider stream.
        },
        cancel,
      });
      const fetchApi = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(body));
      const options = { apiKey: "synthetic", fetchApi };
      const result =
        kind === "discovery"
          ? await createCrustAccountDiscovery(options).discover(context())
          : await createCrustContactEnrichment(options).enrich(
              { profileUrl: "https://linkedin.com/in/synthetic" },
              context(),
            );
      expect(result).toMatchObject({
        outcome: "failed",
        errorCode: "provider_response_malformed",
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
      expect(fetchApi).toHaveBeenCalledOnce();
    },
  );

  it("is inert at construction, makes exactly two fixed free GETs, and preserves safe metadata", async () => {
    const { port, fetchApi } = setup(
      response(permissions(), 200, { "x-request-id": "synthetic-permissions" }),
    );
    expect(fetchApi).not.toHaveBeenCalled();
    expect(await port.discover(context())).toEqual({
      outcome: "available",
      value: {
        personalEmailGranted: true,
        personalEmailStatusGranted: true,
        effectiveRateLimitRpm: 15,
        tokenLimitRpm: null,
        creditsRemaining: 350.25,
      },
      receipts: [
        {
          endpoint: "permissions",
          httpStatus: 200,
          metadata: {
            creditsUsed: null,
            requestId: "synthetic-permissions",
            retryAfterMs: null,
            rateRemaining: null,
          },
        },
        {
          endpoint: "credits",
          httpStatus: 200,
          metadata: {
            creditsUsed: null,
            requestId: null,
            retryAfterMs: null,
            rateRemaining: null,
          },
        },
      ],
    });
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual([
      "https://api.crustdata.com/account/endpoints?path=/person/contact/enrich",
      "https://api.crustdata.com/account/credits",
    ]);
    for (const [, init] of fetchApi.mock.calls) {
      expect(init).toMatchObject({
        method: "GET",
        redirect: "error",
        cache: "no-store",
        headers: {
          Authorization: "Bearer synthetic-crust-key",
          "x-api-version": "2025-11-01",
          Accept: "application/json",
        },
      });
      expect(init?.body).toBeUndefined();
    }
  });

  it.each([null, "", "   "])(
    "does not dispatch with missing key %j",
    async (apiKey) => {
      const fetchApi = vi.fn<typeof fetch>();
      const port = createCrustAccountDiscovery({ apiKey, fetchApi });
      expect(await port.discover(context())).toEqual({
        outcome: "failed",
        errorCode: "provider_not_configured",
        observedAccess: null,
        creditsRemaining: null,
        receipts: [],
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it("stops after unavailable entitlement without fetching credits", async () => {
    const { port, fetchApi } = setup(
      response({
        ...permissions(),
        endpoints: [{ ...endpoint(), status: "disabled" }],
      }),
    );
    expect(await port.discover(context())).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_entitled",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { credits: null }])(
    "preserves an unknown credit balance %#",
    async (account) => {
      const { port } = setup(response(permissions()), response({ account }));
      expect(await port.discover(context())).toMatchObject({
        outcome: "available",
        value: { creditsRemaining: null },
      });
    },
  );
  it.each(["350", -1, 1e100, true])(
    "refuses malformed credits %j",
    async (credits) => {
      const { port } = setup(
        response(permissions()),
        response({ account: { credits } }),
      );
      expect(await port.discover(context())).toMatchObject({
        outcome: "failed",
        errorCode: "provider_response_malformed",
      });
    },
  );
  it("halts on a validated zero credit balance", async () => {
    const { port } = setup(
      response(permissions()),
      response({ account: { credits: 0 } }),
    );
    expect(await port.discover(context())).toMatchObject({
      outcome: "failed",
      errorCode: "provider_credits_exhausted",
      creditsRemaining: 0,
      observedAccess: { effectiveRateLimitRpm: 15 },
    });
  });

  it.each([
    [400, "provider_invalid_request"],
    [401, "provider_authentication_failed"],
    [402, "provider_credits_exhausted"],
    [403, "provider_not_entitled"],
    [404, "provider_response_malformed"],
    [429, "provider_rate_limited"],
    [503, "provider_unavailable"],
  ])(
    "classifies HTTP %i without retry or raw message matching",
    async (status, errorCode) => {
      const { port, fetchApi } = setup(
        response({ message: "private provider prose about credits" }, status),
      );
      const result = await port.discover(context());
      expect(result).toMatchObject({ outcome: "failed", errorCode });
      expect(JSON.stringify(result)).not.toContain("private provider prose");
      expect(fetchApi).toHaveBeenCalledTimes(1);
    },
  );
  it("uses the validated legacy 403 credit type", async () => {
    const { port } = setup(
      response({ error: { type: "insufficient_credits" } }, 403),
    );
    expect(await port.discover(context())).toMatchObject({
      errorCode: "provider_credits_exhausted",
    });
  });
  it("keeps an HTTP permission refusal when its error body is malformed", async () => {
    const { port } = setup(new Response("not json", { status: 403 }));
    expect(await port.discover(context())).toMatchObject({
      errorCode: "provider_not_entitled",
    });
  });
  it("retains first receipt when a revoked key is refused on the credit read", async () => {
    const { port } = setup(response(permissions()), response({}, 401));
    const result = await port.discover(context());
    expect(result).toMatchObject({
      errorCode: "provider_authentication_failed",
      observedAccess: { effectiveRateLimitRpm: 15 },
      creditsRemaining: null,
    });
    expect(result.receipts).toHaveLength(2);
  });
  it("translates reset seconds once and retains unknown/malformed usage", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      response({}, 429, {
        "x-ratelimit-reset": "1.25",
        "x-credits-used": "NaN",
        "x-ratelimit-remaining": "0",
      }),
    );
    const port = createCrustAccountDiscovery({
      apiKey: "synthetic",
      fetchApi,
      random: () => 0.5,
    });
    expect(await port.discover(context())).toMatchObject({
      errorCode: "provider_rate_limited",
      receipts: [
        {
          metadata: { retryAfterMs: 1375, creditsUsed: null, rateRemaining: 0 },
        },
      ],
    });
  });
  it.each(["permissions", "credits"])(
    "stops when %s reports a charge",
    async (billedEndpoint) => {
      const first = response(
        permissions(),
        200,
        billedEndpoint === "permissions" ? { "x-credits-used": "0.25" } : {},
      );
      const second = response({ account: { credits: 12 } }, 200, {
        "x-credits-used": "0.5",
      });
      const { port, fetchApi } = setup(first, second);
      const result = await port.discover(context());
      expect(result).toMatchObject({ errorCode: "provider_discovery_billed" });
      expect(result.receipts.at(-1)?.metadata.creditsUsed).toBe(
        billedEndpoint === "permissions" ? 0.25 : 0.5,
      );
      expect(fetchApi).toHaveBeenCalledTimes(
        billedEndpoint === "permissions" ? 1 : 2,
      );
    },
  );
  it.each(["not json", "x".repeat(262145)])(
    "bounds and validates a successful response body %#",
    async (body) => {
      const { port } = setup(new Response(body));
      expect(await port.discover(context())).toMatchObject({
        errorCode: "provider_response_malformed",
      });
    },
  );
  it("fails closed on a network reset without retry", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("private network detail"));
    const port = createCrustAccountDiscovery({ apiKey: "synthetic", fetchApi });
    expect(await port.discover(context())).toMatchObject({
      errorCode: "provider_unavailable",
      receipts: [{ httpStatus: null }],
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it.each([new Date(NaN), new Date(0)])(
    "does not dispatch an invalid/expired deadline %#",
    async (deadline) => {
      const { port, fetchApi } = setup();
      expect(await port.discover({ ...context(), deadline })).toMatchObject({
        outcome: "failed",
        receipts: [],
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
  it("bounds both reads by one ten-second deadline even if fetch ignores abort", async () => {
    vi.useFakeTimers();
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(permissions()))
      .mockImplementationOnce(() => new Promise(() => {}));
    const port = createCrustAccountDiscovery({ apiKey: "synthetic", fetchApi });
    const result = port.discover(context());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ errorCode: "provider_timeout" });
    expect(fetchApi).toHaveBeenCalledTimes(2);
    expect(fetchApi.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });
  it("honors a shorter caller deadline and cancels a late response", async () => {
    vi.useFakeTimers();
    let resolveResponse: ((response: Response) => void) | undefined;
    const cancel = vi.fn();
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveResponse = resolve;
        }),
    );
    const port = createCrustAccountDiscovery({ apiKey: "synthetic", fetchApi });
    const result = port.discover({
      ...context(),
      deadline: new Date(Date.now() + 5),
    });
    await vi.advanceTimersByTimeAsync(5);
    expect(await result).toMatchObject({ errorCode: "provider_timeout" });
    resolveResponse?.(new Response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(1);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("paces legacy credits from the actual permissions dispatch under the staged cap", async () => {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      if (dispatchedAt.length === 1) {
        clock = 2_000;
        return response({ ...permissions(), token_limit_rpm: 120 });
      }
      return response({ account: { credits: 350 } });
    });
    const result = await createCrustAccountDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: 120,
    });
    expect(result.outcome).toBe("available");
    expect(dispatchedAt).toEqual([0, 2_000]);
  });

  it("honors successful permissions Retry-After before legacy credits when the remaining count is missing", async () => {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? response(permissions(), 200, { "x-ratelimit-reset": "2" })
        : response({ account: { credits: 350 } });
    });
    const result = await createCrustAccountDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      random: () => 0,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: null,
    });
    expect(result.outcome).toBe("available");
    expect(dispatchedAt).toEqual([0, 2_000]);
  });
});

describe("legacy account discovery rate window", () => {
  async function discover(rateCase: CrustRateWindowCase) {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? response(permissions(), rateCase.status, rateCase.headers)
        : response({ account: { credits: 350 } });
    });
    const outcome = await createCrustAccountDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      random: () => 0,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-discovery",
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
