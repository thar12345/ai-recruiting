import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustCompanyIdentify,
  crustCompanyIdentifyUrl,
  parseCrustCompanyIdentifyResponse,
  unavailableCompanyIdentify,
} from "../../src/crust/company-identify.ts";
import {
  syntheticCompanyIdentifyResponse,
  syntheticCompanyIdentifyResponseWithNamelessMatch,
  syntheticCompanyIdentifyResponseWithPipeNamedMatch,
} from "../fixtures/crust/resolve-tool.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-identify-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0",
      ...init.headers,
    },
    status: init.status ?? 200,
  });
}

describe("Crust company identify", () => {
  it("sends the exact frozen request and projects top-three confident matches", async () => {
    const fetchApi = vi.fn(async () => json(syntheticCompanyIdentifyResponse));
    const port = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.identify(
      [
        "Synthetic Fintech Co",
        "Synthetic Robotics Inc",
        "Zzz Unresolvable Synthetic Name",
      ],
      context(),
    );

    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustCompanyIdentifyUrl);
    expect(JSON.parse(String(init.body))).toEqual({
      fields: null,
      names: [
        "Synthetic Fintech Co",
        "Synthetic Robotics Inc",
        "Zzz Unresolvable Synthetic Name",
      ],
    });
    expect(init.headers).toMatchObject({ "x-api-version": "2025-11-01" });
    expect(outcome).toMatchObject({
      dispatched: true,
      outcome: "accepted",
      value: [
        {
          droppedCount: 0,
          query: "Synthetic Fintech Co",
          matches: [
            {
              companyId: 900_101,
              confidence: 1,
              domain: "syntheticfintech.example",
              name: "Synthetic Fintech Co",
            },
          ],
        },
        {
          droppedCount: 0,
          query: "Synthetic Robotics Inc",
          matches: [
            {
              companyId: 900_303,
              confidence: 1,
              domain: "syntheticrobotics.example",
              name: "Synthetic Robotics Inc",
            },
          ],
        },
        // The nonsense name's only candidate sat at confidence 0.6, below
        // the 0.8 floor: the provider never says "no match" itself, so this
        // is the adapter's own decision -- an empty match list.
        {
          droppedCount: 0,
          query: "Zzz Unresolvable Synthetic Name",
          matches: [],
        },
      ],
    });
  });

  it("drops a name failing the canonical wire-literal rule before dispatch", async () => {
    const fetchApi = vi.fn(async () =>
      json([syntheticCompanyIdentifyResponse[1]]),
    );
    const port = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await port.identify(["Synthetic Robotics Inc", "bad|pipe"], context());
    const [, init] = fetchApi.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).names).toEqual([
      "Synthetic Robotics Inc",
    ]);
  });

  it("refuses an all-invalid or empty name list before any network call", async () => {
    const fetchApi = vi.fn();
    const port = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.identify(["bad|pipe"], context());
    expect(outcome).toMatchObject({
      dispatched: false,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("projects a bare array response positionally, one entry per requested name", () => {
    expect(
      parseCrustCompanyIdentifyResponse(syntheticCompanyIdentifyResponse, [
        "Synthetic Fintech Co",
        "Synthetic Robotics Inc",
        "Zzz Unresolvable Synthetic Name",
      ]),
    ).toMatchObject({ ok: true });
    expect(
      parseCrustCompanyIdentifyResponse({ results: [] }, ["Anything"]),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(
      parseCrustCompanyIdentifyResponse(syntheticCompanyIdentifyResponse, [
        "Only one name",
      ]),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("drops a match with a null or absent basic_info.name regardless of confidence, keeping the rest", () => {
    expect(
      parseCrustCompanyIdentifyResponse(
        syntheticCompanyIdentifyResponseWithNamelessMatch,
        ["Synthetic Nameless Co"],
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          droppedCount: 0,
          query: "Synthetic Nameless Co",
          matches: [
            {
              companyId: 900_503,
              confidence: 0.9,
              domain: "syntheticsurvivor.example",
              name: "Synthetic Nameless Survivor",
            },
          ],
        },
      ],
    });
  });

  it("drops a top-three match whose name fails the wire-literal rule, counts it, and never backfills from below (PRO-299)", () => {
    expect(
      parseCrustCompanyIdentifyResponse(
        syntheticCompanyIdentifyResponseWithPipeNamedMatch,
        ["Synthetic Zerocoder"],
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          droppedCount: 1,
          query: "Synthetic Zerocoder",
          matches: [
            {
              companyId: 900_602,
              confidence: 0.9,
              domain: "syntheticclean.example",
              name: "Synthetic Clean Co",
            },
            {
              companyId: 900_603,
              confidence: 0.85,
              domain: "syntheticsteady.example",
              name: "Synthetic Steady Co",
            },
          ],
        },
      ],
    });
  });

  it("invalidates a nonzero-credit answer from this free endpoint", async () => {
    const fetchApi = vi.fn(async () =>
      json([syntheticCompanyIdentifyResponse[1]], {
        headers: { "x-credits-used": "0.03" },
      }),
    );
    const port = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.identify(["Synthetic Robotics Inc"], context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("maps HTTP failures and a transport failure after dispatch", async () => {
    const refused = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () =>
        json({ error: "rate" }, { status: 429 })) as unknown as typeof fetch,
    });
    await expect(
      refused.identify(["Synthetic Robotics Inc"], context()),
    ).resolves.toMatchObject({ dispatched: true, outcome: "failed" });

    const broken = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () => {
        throw new TypeError("socket closed");
      }) as unknown as typeof fetch,
    });
    await expect(
      broken.identify(["Synthetic Robotics Inc"], context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("covers a stalled body under the deadline", async () => {
    const fetchApi = vi.fn(
      async () =>
        new Response(new ReadableStream({ start() {} }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const port = createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.identify(["Synthetic Robotics Inc"], {
        correlationId: "stalled",
        deadline: new Date(Date.now() + 5),
      }),
    ).resolves.toMatchObject({ dispatched: true, outcome: "ambiguous" });
  });

  it("selects the unavailable port without a key, by identity", () => {
    expect(createCrustCompanyIdentify({ apiKey: " ", fetchApi: fetch })).toBe(
      unavailableCompanyIdentify,
    );
  });
});
