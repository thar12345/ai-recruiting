import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPersonaModeMoveOutcomes,
  autonomousSourcingPersonaModes,
} from "../src/index.js";

describe("autonomous sourcing persona modes", () => {
  it("names the two modes, today's behaviour first", () => {
    expect([...autonomousSourcingPersonaModes]).toEqual([
      "per_company",
      "role_personas",
    ]);
  });

  it("names the closed outcomes of the move to role personas", () => {
    expect([...autonomousSourcingPersonaModeMoveOutcomes]).toEqual([
      "moved",
      "unchanged",
      "replayed",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "cycle_active",
      "target_list_build_active",
      "state_conflict",
      "idempotency_conflict",
    ]);
    expect(new Set(autonomousSourcingPersonaModeMoveOutcomes).size).toBe(
      autonomousSourcingPersonaModeMoveOutcomes.length,
    );
  });
});
