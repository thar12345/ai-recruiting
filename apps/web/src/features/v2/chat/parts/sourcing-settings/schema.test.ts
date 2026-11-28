// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  sourcingSettingsPausedSample,
  sourcingSettingsSample,
} from "@/features/v2/sample-data/chat/sourcing-settings";

import { resolveV2ChatPart } from "../validate";
import { sourcingSettingsSchema } from "./schema";

function resolves(data: unknown) {
  return resolveV2ChatPart({ kind: "sourcing-settings", data }).status;
}

describe("sourcingSettingsSchema", () => {
  it("accepts the active and the paused sample", () => {
    expect(
      sourcingSettingsSchema.safeParse(sourcingSettingsSample).success,
    ).toBe(true);
    expect(
      sourcingSettingsSchema.safeParse(sourcingSettingsPausedSample).success,
    ).toBe(true);
  });

  it("rejects enabled cycles that have no next cycle scheduled", () => {
    const data = {
      ...sourcingSettingsSample,
      schedule: { status: "paused", reason: "Approvals stayed low" },
    };

    expect(sourcingSettingsSchema.safeParse(data).success).toBe(false);
    expect(resolves(data)).toBe("unsupported");
  });

  it("rejects paused cycles that still show a scheduled next cycle", () => {
    const data = { ...sourcingSettingsSample, enabled: false };

    expect(resolves(data)).toBe("unsupported");
  });

  it.each([0, 101, 1.5])(
    "rejects a reviewed percent of %s",
    (reviewedPercent) => {
      const data = {
        ...sourcingSettingsSample,
        schedule: { status: "scheduled", cycle: 3, reviewedPercent },
      };

      expect(resolves(data)).toBe("unsupported");
    },
  );

  it("rejects an unknown role and a negative amount", () => {
    expect(resolves({ ...sourcingSettingsSample, roleId: "cto" })).toBe(
      "unsupported",
    );
    expect(resolves({ ...sourcingSettingsSample, weeklySpendCapUsd: -1 })).toBe(
      "unsupported",
    );
  });

  it("allows no proposal and no change prompts", () => {
    const { changePrompts, proposalId, ...bare } = sourcingSettingsSample;

    expect(changePrompts).toBeDefined();
    expect(proposalId).toBeDefined();
    expect(resolves(bare)).toBe("ok");
  });
});
