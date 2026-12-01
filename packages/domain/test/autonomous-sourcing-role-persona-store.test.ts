import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPersonaRunBeginOutcomes,
  autonomousSourcingPersonaRunCompleteOutcomes,
  autonomousSourcingPersonaRunFailOutcomes,
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunStatuses,
  autonomousSourcingPersonaRunTriggers,
  autonomousSourcingRolePersonaCompanyKinds,
  autonomousSourcingRolePersonaCounters,
  autonomousSourcingRolePersonaLoadOutcomes,
  autonomousSourcingRolePersonaRetireReasons,
  autonomousSourcingRolePersonaStatuses,
  autonomousSourcingRolePersonaVersionOrigins,
} from "../src/index.js";

// Each list is a literal in SQL as well. Pinning it here makes a change a deliberate edit of both.
const pinned: ReadonlyArray<readonly [string, readonly string[], string[]]> = [
  ["statuses", autonomousSourcingRolePersonaStatuses, ["active", "retired"]],
  [
    "retire reasons",
    autonomousSourcingRolePersonaRetireReasons,
    ["writer_dropped", "member_retired", "low_approval"],
  ],
  [
    "version origins",
    autonomousSourcingRolePersonaVersionOrigins,
    ["agent", "human_edit"],
  ],
  [
    "company kinds",
    autonomousSourcingRolePersonaCompanyKinds,
    ["source", "past"],
  ],
  [
    "run triggers",
    autonomousSourcingPersonaRunTriggers,
    ["first", "brief_changed", "feedback", "lessons", "member_request"],
  ],
  [
    "run statuses",
    autonomousSourcingPersonaRunStatuses,
    ["writing", "completed", "failed"],
  ],
  [
    "run failure reasons",
    autonomousSourcingPersonaRunFailureReasons,
    [
      "not_enabled",
      "role_inactive",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
      "configuration_unavailable",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_permission_denied",
      "provider_rate_limited",
      "provider_refused",
      "provider_timeout",
      "provider_unavailable",
      "provider_unknown_failure",
      "provider_incomplete",
      "output_invalid",
      "attempt_interrupted",
      "workflow_retries_exhausted",
      "cycle_ended",
      "completion_refused",
    ],
  ],
  [
    "counters",
    autonomousSourcingRolePersonaCounters,
    ["found", "codePassed", "strong", "maybe", "no", "approved", "rejected"],
  ],
  [
    "begin outcomes",
    autonomousSourcingPersonaRunBeginOutcomes,
    [
      "opened",
      "replayed",
      "ended",
      "run_open",
      "idempotency_conflict",
      "invalid_request",
      "role_not_found",
      "role_inactive",
      "not_role_personas",
    ],
  ],
  [
    "complete outcomes",
    autonomousSourcingPersonaRunCompleteOutcomes,
    [
      "completed",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
      "ai_run_invalid",
      "persona_not_found",
      "member_held",
      "company_not_offered",
      "spec_invalid",
      "persona_count",
      "label_duplicate",
    ],
  ],
  [
    "fail outcomes",
    autonomousSourcingPersonaRunFailOutcomes,
    ["failed", "replayed", "stale", "not_found", "invalid_request"],
  ],
  [
    "load outcomes",
    autonomousSourcingRolePersonaLoadOutcomes,
    ["loaded", "actor_forbidden", "role_not_found"],
  ],
];

describe("autonomous sourcing role persona store vocabulary", () => {
  it.each(pinned)("pins the %s literally", (_name, actual, expected) => {
    expect([...actual]).toEqual(expected);
  });

  it.each(pinned)("has no repeated value in the %s", (_name, actual) => {
    expect(new Set(actual).size).toBe(actual.length);
  });
});
