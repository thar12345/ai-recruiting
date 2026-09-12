import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableSourcingSignalProbe } from "@provena/application";
import { buildSourcingSignalProbeWireRequest } from "@provena/contracts";

import {
  createCrustSignalProbe,
  parseCrustSignalProbeRequest,
  projectCrustSignalProbeProfiles,
} from "../../src/crust/signal-probe.ts";

const context = () =>
  Object.freeze({
    correlationId: "signal-probe-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0.03",
      "x-request-id": "synthetic-request-1",
      ...init.headers,
    },
    status: init.status ?? 200,
  });
}

describe("Crust signal probe adapter", () => {
  it("fails closed without a key", () => {
    expect(createCrustSignalProbe({ apiKey: " ", fetchApi: vi.fn() })).toBe(
      unavailableSourcingSignalProbe,
    );
  });

  it("builds only the closed identity-plus-flag request", () => {
    expect(
      buildSourcingSignalProbeWireRequest("recently_changed_jobs", [3, 7]),
    ).toEqual({
      fields: ["crustdata_person_id"],
      filters: {
        conditions: [
          { field: "crustdata_person_id", type: "in", value: [3, 7] },
          { field: "recently_changed_jobs", type: "=", value: true },
        ],
        op: "and",
      },
      limit: 2,
      sorts: [{ field: "crustdata_person_id", order: "asc" }],
    });
    expect(
      buildSourcingSignalProbeWireRequest("open_to_work", [3]).filters
        .conditions[1],
    ).toEqual({
      field: "professional_network.open_to_cards",
      type: "in",
      value: ["CAREER_INTEREST"],
    });
    const valid = buildSourcingSignalProbeWireRequest("open_to_work", [3, 7]);
    for (const input of [
      { ...valid, limit: 500 },
      { ...valid, fields: ["crustdata_person_id", "basic_profile.name"] },
      {
        ...valid,
        filters: {
          ...valid.filters,
          conditions: [
            { field: "crustdata_person_id", type: "in", value: [7, 3] },
            valid.filters.conditions[1],
          ],
        },
      },
      { ...valid, post_processing: { exclude_profiles: [] } },
    ])
      expect(parseCrustSignalProbeRequest(input)).toEqual({
        errorCode: "provider_invalid_request",
        ok: false,
      });
    expect(() =>
      buildSourcingSignalProbeWireRequest(
        "open_to_work",
        Array.from({ length: 101 }, (_, index) => index + 1),
      ),
    ).toThrow();
  });

  it("keeps only requested integer identities and discards every other key", () => {
    expect(
      projectCrustSignalProbeProfiles(
        [
          { crustdata_person_id: 7, basic_profile: { name: "must not keep" } },
          { crustdata_person_id: 3 },
        ],
        [3, 7, 9],
      ),
    ).toEqual({ ok: true, value: [3, 7] });
    for (const profiles of [
      [{ crustdata_person_id: 11 }],
      [{ crustdata_person_id: 3 }, { crustdata_person_id: 3 }],
      [{ crustdata_person_id: "3" }],
      [{ name: "no identity" }],
      [null],
    ])
      expect(projectCrustSignalProbeProfiles(profiles, [3, 7])).toEqual({
        errorCode: "provider_response_malformed",
        ok: false,
      });
  });

  it("dispatches one Search and returns identities only", async () => {
    const fetchApi = vi.fn(async () =>
      json({
        next_cursor: null,
        profiles: [{ crustdata_person_id: 7, headline: "must not keep" }],
        total_count: 1,
      }),
    );
    const port = createCrustSignalProbe({ apiKey: "synthetic", fetchApi });
    const result = await port.probe(
      { flag: "recently_changed_jobs", providerPersonIds: [3, 7] },
      context(),
    );
    expect(result).toMatchObject({
      dispatched: true,
      metadata: {
        creditsUsedMilli: 30,
        privateRequestId: "synthetic-request-1",
      },
      outcome: "accepted",
      value: { matchedProviderPersonIds: [7] },
    });
    expect(JSON.stringify(result)).not.toContain("must not keep");
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.crustdata.com/person/search");
    expect(JSON.parse(String(init.body))).toEqual(
      buildSourcingSignalProbeWireRequest("recently_changed_jobs", [3, 7]),
    );
  });

  it("maps provider failures and malformed identities without reflecting provider prose", async () => {
    const cases = [
      [
        json({ error: { message: "nope" } }, { status: 401 }),
        "provider_authentication_failed",
      ],
      [
        json({ profiles: [{ crustdata_person_id: 99 }] }),
        "provider_response_malformed",
      ],
      [
        json({
          profiles: [
            { crustdata_person_id: 3 },
            { crustdata_person_id: 7 },
            { crustdata_person_id: 8 },
          ],
        }),
        "provider_response_over_cardinality",
      ],
    ] as const;
    for (const [response, errorCode] of cases) {
      const port = createCrustSignalProbe({
        apiKey: "synthetic",
        fetchApi: vi.fn(async () => response),
      });
      await expect(
        port.probe(
          { flag: "open_to_work", providerPersonIds: [3, 7] },
          context(),
        ),
      ).resolves.toMatchObject({
        dispatched: true,
        errorCode,
        outcome: "failed",
      });
    }
  });

  it("refuses an invalid identity list before any request", async () => {
    const fetchApi = vi.fn();
    const port = createCrustSignalProbe({ apiKey: "synthetic", fetchApi });
    await expect(
      port.probe(
        { flag: "open_to_work", providerPersonIds: [7, 3] },
        context(),
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
