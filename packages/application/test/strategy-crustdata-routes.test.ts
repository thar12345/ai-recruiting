import { describe, expect, it } from "vitest";

import {
  sourcingCrustRouteSortWires,
  sourcingProfessionalSearchProjectionV2,
  sourcingRunRoutesEnvelopeSchema,
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  buildStrategyCrustdataRouteRequests,
  buildStrategyCrustdataSearchRequest,
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
} from "../src/strategy-crustdata-compiler.ts";

const vector = strategyCrustdataGoldenVectorsV3.find(
  (candidate) => candidate.id === "nyc_senior_ic",
);
if (!vector) throw new Error("Expected the NYC senior IC Filters V3 vector");

/** Two named routes over the reviewed vector's two root alternatives. */
const routedFilters = Object.freeze({
  ...vector.input.filters,
  routes: [
    {
      childId: "senior_engineer",
      intent: "Core NYC ICs",
      kind: "filtered",
      share: 70,
      sort: "profile_updated",
    },
    {
      childId: "staff_title",
      intent: "Staff engineers",
      kind: "filtered",
      share: 30,
      sort: "company_tenure",
    },
  ],
}) as Parameters<typeof compileStrategyCrustdataFilters>[0]["filters"];

const rankedQuery = "Staff Software Engineer backend distributed systems";

/** The same alternatives with the staff alternative ranked by relevance. */
const rankedFilters = Object.freeze({
  ...vector.input.filters,
  routes: [
    {
      childId: "senior_engineer",
      intent: "Core NYC ICs",
      kind: "filtered",
      share: 70,
      sort: "profile_updated",
    },
    {
      childId: "staff_title",
      intent: "Staff backend engineers",
      kind: "ranked",
      query: rankedQuery,
      share: 30,
    },
  ],
}) as Parameters<typeof compileStrategyCrustdataFilters>[0]["filters"];

const exclusions = [
  "https://www.linkedin.com/in/synthetic-excluded-a",
  "https://www.linkedin.com/in/synthetic-excluded-b",
];

async function compiled(filters: typeof routedFilters) {
  const result = await compileStrategyCrustdataFilters({
    asOfDateUtc: vector!.input.asOfDate,
    filters,
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!result.ok) throw new Error("Expected the vector to compile");
  return result.value;
}

describe("Strategy Crustdata retrieval routes", () => {
  it("compiles content without routes to one route over the exact whole filter", async () => {
    const whole = await compiled(vector!.input.filters);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: vector!.input.filters,
    });
    expect(routes.ok).toBe(true);
    if (!routes.ok) return;
    expect(routes.value).toEqual([
      {
        childId: null,
        cohort: null,
        filterHash: whole.filterHash,
        intent: null,
        kind: "filtered",
        ordinal: 0,
        share: 100,
        sort: "profile_updated",
        sorts: sourcingCrustRouteSortWires.profile_updated,
        wireFilter: whole.wireFilter,
      },
    ]);

    const plan = await buildStrategyCrustdataRouteRequests({
      compiled: whole,
      excludedLinkedInProfileUrls: exclusions,
      maximumExclusions: 5_000,
      projection: sourcingProfessionalSearchProjectionV2,
      requestedBatchSize: 300,
      routes: routes.value,
    });
    const legacy = await buildStrategyCrustdataSearchRequest({
      compiled: whole,
      excludedLinkedInProfileUrls: exclusions,
      maximumExclusions: 5_000,
      projection: sourcingProfessionalSearchProjectionV2,
      requestedBatchSize: 300,
    });
    expect(plan.ok && legacy.ok).toBe(true);
    if (!plan.ok || !legacy.ok) return;
    // One whole-root route dispatches exactly the request a Run froze before
    // routes existed, so its hash is the Run's request hash.
    expect(plan.value.whole).toEqual(legacy.value);
    expect(plan.value.envelope.routes).toHaveLength(1);
    expect(plan.value.envelope.routes[0]).toMatchObject({
      limit: 300,
      requestHash: legacy.value.requestHash,
    });
    expect(plan.value.envelope.routes[0]!.request).not.toHaveProperty(
      "post_processing",
    );
  });

  it("restricts the compiled root to each named route and conjoins every hard constraint", async () => {
    const whole = await compiled(routedFilters);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: routedFilters,
    });
    expect(routes.ok).toBe(true);
    if (!routes.ok) return;
    const [rootNode, ...hardNodes] = whole.wireFilter.conditions;
    if (rootNode === undefined || !("conditions" in rootNode))
      throw new Error("Expected a compiled root group");
    expect(routes.value.map((route) => route.wireFilter)).toEqual([
      {
        conditions: [
          { conditions: [rootNode.conditions[0]], op: "or" },
          ...hardNodes,
        ],
        op: "and",
      },
      {
        conditions: [
          { conditions: [rootNode.conditions[1]], op: "or" },
          ...hardNodes,
        ],
        op: "and",
      },
    ]);
    expect(
      routes.value.map((route) =>
        route.kind === "filtered" ? route.sorts : null,
      ),
    ).toEqual([
      sourcingCrustRouteSortWires.profile_updated,
      sourcingCrustRouteSortWires.company_tenure,
    ]);
    expect(new Set(routes.value.map((route) => route.filterHash)).size).toBe(2);
  });

  it("freezes route limits that sum to the batch with exclusions stored once", async () => {
    const whole = await compiled(routedFilters);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: routedFilters,
    });
    if (!routes.ok) throw new Error("Expected routes");
    const plan = await buildStrategyCrustdataRouteRequests({
      compiled: whole,
      excludedLinkedInProfileUrls: exclusions,
      maximumExclusions: 5_000,
      projection: sourcingProfessionalSearchProjectionV2,
      requestedBatchSize: 100,
      routes: routes.value,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const envelope = sourcingRunRoutesEnvelopeSchema.parse(plan.value.envelope);
    expect(envelope.excludedLinkedInProfileUrls).toEqual(exclusions);
    expect(envelope.routes.map((route) => route.limit)).toEqual([70, 30]);
    expect(
      envelope.routes.map((route) => [
        route.ordinal,
        route.childId,
        route.request.limit,
        "sorts" in route.request ? route.request.sorts : null,
      ]),
    ).toEqual([
      [0, "senior_engineer", 70, sourcingCrustRouteSortWires.profile_updated],
      [1, "staff_title", 30, sourcingCrustRouteSortWires.company_tenure],
    ]);
    expect(
      envelope.routes.every((route) => !("post_processing" in route.request)),
    ).toBe(true);
    // supabase/tests/86_sourcing_run_routes.test.sql pins these hashes for the
    // database's own derivation of the same request.
    expect(
      envelope.routes.map((route) => [route.filterHash, route.requestHash]),
    ).toMatchInlineSnapshot(`
      [
        [
          "205d9a81ce10e9b6c53f17ded018513f13829bad31659045ca6ced61f1baa7e9",
          "05a74c40db8a05d66c2f0c726eea2c8eed291919f6ea5633a1c9fd480501a5f2",
        ],
        [
          "1ded40672e2a874d2e2ae11c65d8074505aa87761e8438e0b03ffbc4d5aeef3a",
          "a8337a79f72dfa0a23a6dbf461af388e99530948bb5908d615e5633d29489da7",
        ],
      ]
    `);
    expect(plan.value.whole.requestHash).toMatchInlineSnapshot(
      `"54399f9f2ad8dbc44e9f6c2a59c896c25986ac98674e24ee2f3023e18d1b44d1"`,
    );
    expect(
      canonicalStrategyJson(plan.value.whole.request),
    ).toMatchInlineSnapshot(
      `"{"fields":["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools","metadata.updated_at","profile_ranking","basic_profile.normalized_title"],"filters":{"conditions":[{"conditions":[{"conditions":[{"field":"experience.employment_details.current.title","type":"in","value":["Senior Software Engineer","Software Engineer"]},{"field":"experience.employment_details.current.seniority_level","type":"=","value":"Senior"},{"conditions":[{"field":"experience.employment_details.current.function_category","type":"=","value":"Engineering"},{"field":"experience.employment_details.current.function_category","type":"=","value":"Research"}],"op":"or"}],"op":"and"},{"field":"experience.employment_details.current.title","type":"[.]","value":"Staff Software Engineer"}],"op":"or"},{"field":"basic_profile.location.state","type":"in","value":["Connecticut","New Jersey","New York"]},{"field":"experience.employment_details.current.title","type":"(!)","value":"Founder"},{"field":"years_of_experience_raw","type":"=>","value":5}],"op":"and"},"limit":100,"post_processing":{"exclude_profiles":["https://www.linkedin.com/in/synthetic-excluded-a","https://www.linkedin.com/in/synthetic-excluded-b"]},"sorts":[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]}"`,
    );
  });

  it("refuses a plan whose routes do not fit the batch minimum", async () => {
    const children = [0, 1, 2, 3, 4].map((index) => ({
      field: "current_title",
      id: `title_${index}`,
      kind: "set",
      polarity: "include",
      values: [`Engineer ${index}`],
    }));
    const whole = await compiled(vector!.input.filters);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: vector!.input.filters,
    });
    if (!routes.ok) throw new Error("Expected routes");
    const tooMany = Array.from({ length: 5 }, (_, ordinal) => ({
      ...routes.value[0]!,
      childId: children[ordinal]!.id,
      intent: `Route ${ordinal}`,
      ordinal,
      share: 20,
    }));
    await expect(
      buildStrategyCrustdataRouteRequests({
        compiled: whole,
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 0,
        requestedBatchSize: 100,
        routes: tooMany,
      }),
    ).resolves.toMatchObject({ ok: false });
  });
});

describe("Strategy Crustdata ranked routes", () => {
  it("compiles a ranked route over the same exact pool with its query and no order", async () => {
    const whole = await compiled(rankedFilters);
    const ranked = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: rankedFilters,
    });
    const filtered = await compileStrategyCrustdataRoutes({
      compiled: await compiled(routedFilters),
      filters: routedFilters,
    });
    expect(ranked.ok && filtered.ok).toBe(true);
    if (!ranked.ok || !filtered.ok) return;
    const route = ranked.value[1]!;
    expect(route).toMatchObject({
      childId: "staff_title",
      kind: "ranked",
      ordinal: 1,
      query: rankedQuery,
      share: 30,
    });
    expect(route).not.toHaveProperty("sort");
    expect(route).not.toHaveProperty("sorts");
    // The ranked route searches exactly the pool its filtered twin reads.
    expect(route.wireFilter).toEqual(filtered.value[1]!.wireFilter);
    expect(route.filterHash).toBe(filtered.value[1]!.filterHash);
  });

  it("freezes an exact-pool hybrid request capped at the relevance window", async () => {
    const whole = await compiled(rankedFilters);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: rankedFilters,
    });
    if (!routes.ok) throw new Error("Expected routes");
    const plan = await buildStrategyCrustdataRouteRequests({
      compiled: whole,
      excludedLinkedInProfileUrls: exclusions,
      maximumExclusions: 5_000,
      projection: sourcingProfessionalSearchProjectionV2,
      requestedBatchSize: 500,
      routes: routes.value,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const envelope = sourcingRunRoutesEnvelopeSchema.parse(plan.value.envelope);
    // Unbounded shares would give the ranked route 150 rows.
    expect(envelope.routes.map((route) => route.limit)).toEqual([400, 100]);
    const ranked = envelope.routes[1]!;
    expect(ranked).toMatchObject({ kind: "ranked", query: rankedQuery });
    expect(ranked).not.toHaveProperty("sort");
    expect(ranked.request).toEqual({
      fields: [...sourcingProfessionalSearchProjectionV2, "fit"],
      filters: routes.value[1]!.wireFilter,
      limit: 100,
      mode: "exact",
      search: { mode: "hybrid", query: rankedQuery },
    });
    // The dispatched request carries the Run's exclusions, so the hash
    // covers them; the database's derivation pins the same values.
    expect([ranked.filterHash, ranked.requestHash]).toMatchInlineSnapshot(`
      [
        "1ded40672e2a874d2e2ae11c65d8074505aa87761e8438e0b03ffbc4d5aeef3a",
        "b16cb4c16a63b5442007ca13758905c921a64eebf8588911b386f3ea373d8609",
      ]
    `);
  });

  it("refuses a batch the ranked routes cannot hold within the window", async () => {
    const bothRanked = Object.freeze({
      ...vector!.input.filters,
      routes: [
        {
          childId: "senior_engineer",
          intent: "Core NYC ICs",
          kind: "ranked",
          query: "Senior Software Engineer New York",
          share: 50,
        },
        {
          childId: "staff_title",
          intent: "Staff backend engineers",
          kind: "ranked",
          query: rankedQuery,
          share: 50,
        },
      ],
    }) as Parameters<typeof compileStrategyCrustdataFilters>[0]["filters"];
    const whole = await compiled(bothRanked);
    const routes = await compileStrategyCrustdataRoutes({
      compiled: whole,
      filters: bothRanked,
    });
    if (!routes.ok) throw new Error("Expected routes");
    await expect(
      buildStrategyCrustdataRouteRequests({
        compiled: whole,
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 0,
        requestedBatchSize: 300,
        routes: routes.value,
      }),
    ).resolves.toEqual({
      error: { code: "ranked_route_limit_exceeded" },
      ok: false,
    });
  });
});
