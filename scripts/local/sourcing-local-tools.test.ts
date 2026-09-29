import assert from "node:assert/strict";
import test from "node:test";

import {
  sourcingRunSearchWireRequest,
  toModelCompany,
} from "./sourcing-local-tools.js";

/**
 * PRO-299 (P0b). `toModelCompany` mirrors
 * `apps/workflows/src/lib/sourcing-chat-find-companies.ts`'s own function of
 * the same name exactly: a nameless observation is dropped uncounted, and a
 * named observation whose canonical name fails the filter-value literal
 * rule is dropped too. Named directly (not through
 * `createLocalSourcingChatFindCompanies`) because this module's dynamic
 * `@provena/integrations/crust` import trips `server-only` under
 * `tsx --test`.
 */

function cleanObservation() {
  return {
    acquisitionStatus: null,
    companyName: "Synthetic Clean Co",
    headcountGrowth12mBp: 22_000,
    headcountGrowth1mBp: 1_200,
    headcountGrowth3mBp: 4_000,
    headcountGrowth6mBp: 9_000,
    headcountTotal: 120,
    lastFundingRoundType: "series_a",
    lastFundraiseOn: "2026-03-12",
    providerCompanyId: 900_412,
  };
}

test("toModelCompany drops a pipe-named observation, keeping a clean one projected", () => {
  const pipeNamed = {
    ...cleanObservation(),
    companyName:
      "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
    providerCompanyId: 900_411,
  };
  assert.equal(toModelCompany(pipeNamed), null);

  const projected = toModelCompany(cleanObservation());
  assert.deepEqual(projected, {
    acquisitionStatus: null,
    companyId: 900_412,
    growth12mPercent: 220,
    growth3mPercent: 40,
    growth6mPercent: 90,
    headcount: 120,
    lastFundingRoundType: "series_a",
    lastFundraiseOn: "2026-03-12",
    name: "Synthetic Clean Co",
  });
});

test("toModelCompany drops a nameless observation too", () => {
  assert.equal(
    toModelCompany({ ...cleanObservation(), companyName: null }),
    null,
  );
});

const compiledSearch = Object.freeze({
  filters: Object.freeze({ field: "current_title" }),
  sorts: Object.freeze([{ direction: "asc", field: "id" }]),
}) as unknown as Parameters<typeof sourcingRunSearchWireRequest>[0]["compiled"];

test("sourcingRunSearchWireRequest forwards the provider's page cursor, as the workflows adapter does", () => {
  const wire = sourcingRunSearchWireRequest(
    { compiled: compiledSearch, cursor: "opaque-page-two-cursor", limit: 100 },
    ["crustdata_person_id"],
  ) as unknown as Record<string, unknown>;
  assert.equal(wire["cursor"], "opaque-page-two-cursor");
  assert.equal(wire["limit"], 100);
  assert.deepEqual(wire["fields"], ["crustdata_person_id"]);
});

test("sourcingRunSearchWireRequest omits the cursor on page one, whether null or absent", () => {
  for (const request of [
    { compiled: compiledSearch, cursor: null, limit: 100 },
    { compiled: compiledSearch, limit: 100 },
  ]) {
    const wire = sourcingRunSearchWireRequest(request, [
      "crustdata_person_id",
    ]) as unknown as Record<string, unknown>;
    assert.equal("cursor" in wire, false);
  }
});
