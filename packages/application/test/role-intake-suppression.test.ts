import { describe, expect, it } from "vitest";

import { assessRoleIntakeSuppressionReadiness } from "../src/role-intake-suppression.js";

describe("Role intake suppression dependency readiness", () => {
  it("preserves the existing Role intake path when no upload was requested", () => {
    expect(assessRoleIntakeSuppressionReadiness(false)).toEqual({
      ok: true,
      outcome: "not_requested",
    });
  });

  it("fails a requested upload closed with a stable sanitized error", () => {
    const result = assessRoleIntakeSuppressionReadiness(true);

    expect(result).toEqual({
      error: {
        code: "role_intake_suppression_unavailable",
        kind: "unavailable",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /email|linkedin|name|csv|@|https?:\/\//iu,
    );
  });

  it.each([
    undefined,
    null,
    "person@example.test",
    new Uint8Array([1, 2, 3]),
    { rawCsv: "email\\nperson@example.test" },
  ])("rejects non-boolean boundary input without retaining it", (input) => {
    const result = assessRoleIntakeSuppressionReadiness(input);

    expect(result).toEqual({
      error: {
        code: "role_intake_suppression_request_invalid",
        kind: "validation",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain("person@example.test");
  });
});
