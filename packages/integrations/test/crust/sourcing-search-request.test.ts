import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { compileSourcingSearch } from "@provena/application";
import {
  crustIndexedSearchRequestSchema,
  crustProfessionalSearchProjectionV1,
} from "../../src/crust/professional-search-contract.ts";

/**
 * Read at runtime rather than statically imported: a static import across
 * `packages/application/test` would cross the package boundary
 * dependency-cruiser enforces (`integrations-uses-public-package-exports`),
 * and this fixture is a test vector, not a public `@provena/application`
 * export.
 */
const vectorsPath = fileURLToPath(
  new URL(
    "../../../application/test/sourcing-search.vectors.json",
    import.meta.url,
  ),
);
const vectors: {
  cases: ReadonlyArray<{ asOfDateUtc: string; name: string; spec: unknown }>;
} = JSON.parse(readFileSync(vectorsPath, "utf8"));

/**
 * F1's compiler output has never been sent to Crustdata. This is the promised
 * proof that every golden `{filters, sorts}` pair still parses through the
 * real adapter's request schema, so a future release feature does not
 * discover a wire-shape mismatch the golden tests could not see.
 */
describe("sourcing search compiler output against the real Crust adapter schema", () => {
  it.each(vectors.cases)("parses: $name", ({ asOfDateUtc, spec }) => {
    const compiled = compileSourcingSearch(spec, { asOfDateUtc });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const request = {
      fields: [...crustProfessionalSearchProjectionV1],
      filters: compiled.value.filters,
      limit: 100,
      sorts: compiled.value.sorts,
    };
    const parsed = crustIndexedSearchRequestSchema.safeParse(request);
    expect(parsed.success).toBe(true);
  });
});
