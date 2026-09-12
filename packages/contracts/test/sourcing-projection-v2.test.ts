import { describe, expect, it } from "vitest";

import {
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  sourcingProfessionalSearchProjectionV2,
  sourcingProfileSchemaVersionForProjection,
  strategyCrustdataGoldenVectors,
} from "../src/index.ts";

const filters = strategyCrustdataGoldenVectors[0]?.expected;
if (!filters) throw new Error("Expected a Strategy conformance vector");

const base = {
  fields: [...sourcingProfessionalSearchProjectionV2],
  filters,
  limit: 300,
};

describe("Search projection V2", () => {
  it("maps each exact projection to the snapshot schema it produces", () => {
    expect(
      sourcingProfileSchemaVersionForProjection(
        sourcingProfessionalSearchProjectionV1,
      ),
    ).toBe(1);
    expect(
      sourcingProfileSchemaVersionForProjection(
        sourcingProfessionalSearchProjectionV2,
      ),
    ).toBe(2);
    expect(
      sourcingProfileSchemaVersionForProjection(
        [...sourcingProfessionalSearchProjectionV2].reverse(),
      ),
    ).toBeNull();
  });

  it("accepts exactly the closed sort union with the V2 projection", () => {
    for (const sorts of [
      [{ field: "crustdata_person_id", order: "asc" }],
      [
        { field: "metadata.updated_at", order: "desc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    ])
      expect(
        sourcingCrustSearchTransportRequestSchema.safeParse({ ...base, sorts })
          .success,
      ).toBe(true);
    for (const sorts of [
      [{ field: "metadata.updated_at", order: "desc" }],
      [
        { field: "metadata.updated_at", order: "asc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    ])
      expect(
        sourcingCrustSearchTransportRequestSchema.safeParse({ ...base, sorts })
          .success,
      ).toBe(false);
  });

  it("refuses a partial or reordered V2 projection", () => {
    const sorts = [{ field: "crustdata_person_id", order: "asc" }];
    for (const fields of [
      sourcingProfessionalSearchProjectionV2.slice(0, -1),
      [...sourcingProfessionalSearchProjectionV2].reverse(),
    ])
      expect(
        sourcingCrustSearchTransportRequestSchema.safeParse({
          ...base,
          fields,
          sorts,
        }).success,
      ).toBe(false);
  });
});
