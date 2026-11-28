import { describe, expect, it } from "vitest";

import {
  sampleSettings,
  sampleSettingsUnavailable,
} from "../sample-data/settings";
import {
  needsAttentionCount,
  parseSettingsPreview,
  parseSettingsSection,
  sendingMailboxCount,
  settingsSectionIds,
} from "./settings-sections";

describe("parseSettingsSection", () => {
  it("opens each known section", () => {
    for (const id of settingsSectionIds) {
      expect(parseSettingsSection(id)).toBe(id);
    }
  });

  it("falls back to Members for anything else", () => {
    expect(parseSettingsSection(undefined)).toBe("members");
    expect(parseSettingsSection("bogus")).toBe("members");
    expect(parseSettingsSection("")).toBe("members");
    expect(parseSettingsSection(["sending", "policy"])).toBe("members");
  });
});

describe("parseSettingsPreview", () => {
  it("recognises only the unavailable preview", () => {
    expect(parseSettingsPreview("unavailable")).toBe("unavailable");
    expect(parseSettingsPreview("empty")).toBeNull();
    expect(parseSettingsPreview(undefined)).toBeNull();
    expect(parseSettingsPreview(["unavailable"])).toBeNull();
  });
});

describe("the section notes", () => {
  it("counts the connections that need attention", () => {
    expect(needsAttentionCount(sampleSettings.connections)).toBe(1);
  });

  it("counts the mailboxes that have started sending", () => {
    expect(sendingMailboxCount(sampleSettings.sending)).toBe(3);
  });

  it("has no count for a section that could not load", () => {
    expect(
      needsAttentionCount(sampleSettingsUnavailable.connections),
    ).toBeNull();
    expect(sendingMailboxCount(sampleSettingsUnavailable.sending)).toBeNull();
  });
});
