import { describe, expect, it } from "vitest";
import { parseWorkflowsEnv } from "../src/internal/runtime-env.ts";
import { parseWorkflowsReadinessEnv } from "../src/internal/workflows-readiness-env.ts";
import { localWorkflowsEnv } from "./fixtures.ts";
const grantId = "00000000-0000-4000-8000-000000000001";

describe.each([parseWorkflowsEnv, parseWorkflowsReadinessEnv])(
  "explicit scoped policy",
  (parse) => {
    it("leaves old composition general and preserves independently disabled send gates", () => {
      expect(parse(localWorkflowsEnv)).not.toHaveProperty(
        "sendingScopedAcceptance",
      );
      const configured = parse({
        ...localWorkflowsEnv,
        SENDING_AUTHORITY_POLICY: "scoped_acceptance_v1",
        SENDING_SCOPED_GRANT_ID: grantId,
      });
      expect(configured.sendingScopedAcceptance).toEqual({ grantId });
      expect(configured.sendingReleaseEnabled).toBe(false);
      expect(configured.instantlyProviderExecutionEnabled).toBe(false);
    });
    it.each([
      { SENDING_SCOPED_GRANT_ID: grantId },
      { SENDING_AUTHORITY_POLICY: "scoped_acceptance_v1" },
      {
        SENDING_AUTHORITY_POLICY: "general_v1",
        SENDING_SCOPED_GRANT_ID: grantId,
      },
      { SENDING_AUTHORITY_POLICY: "qa", SENDING_SCOPED_GRANT_ID: grantId },
      {
        SENDING_AUTHORITY_POLICY: "scoped_acceptance_v1",
        SENDING_SCOPED_GRANT_ID: "secret-invalid-value",
      },
    ])(
      "rejects mixed/missing/unknown policy instead of falling back %j",
      (change) => {
        expect(() => parse({ ...localWorkflowsEnv, ...change })).toThrow(
          "SENDING_AUTHORITY_POLICY/SENDING_SCOPED_GRANT_ID",
        );
        try {
          parse({ ...localWorkflowsEnv, ...change });
        } catch (error) {
          expect(String(error)).not.toContain("secret-invalid-value");
        }
      },
    );
  },
);
