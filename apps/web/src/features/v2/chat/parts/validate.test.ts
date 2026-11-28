// @vitest-environment node

import { describe, expect, it } from "vitest";

import { v2ChatSamplePayloads } from "@/features/v2/sample-data/chat";

import { v2ChatPartKinds } from "./kinds";
import { resolveV2ChatPart } from "./validate";

describe("resolveV2ChatPart", () => {
  it("returns the parsed data for a valid sample of every kind", () => {
    for (const { slug } of v2ChatPartKinds) {
      const sample = v2ChatSamplePayloads[slug];

      expect(resolveV2ChatPart({ kind: slug, data: sample }), slug).toEqual({
        status: "ok",
        kind: slug,
        data: sample,
      });
    }
  });

  it("gives unsupported for an unknown kind", () => {
    expect(resolveV2ChatPart({ kind: "hologram", data: {} })).toEqual({
      status: "unsupported",
    });
  });

  it("gives unsupported for data of the wrong type, a missing field and null", () => {
    const { notice } = { notice: v2ChatSamplePayloads.notice };

    expect(resolveV2ChatPart({ kind: "notice", data: "text" })).toEqual({
      status: "unsupported",
    });
    expect(resolveV2ChatPart({ kind: "notice", data: null })).toEqual({
      status: "unsupported",
    });
    expect(resolveV2ChatPart({ kind: "notice", data: undefined })).toEqual({
      status: "unsupported",
    });
    expect(
      resolveV2ChatPart({
        kind: "notice",
        data: { ...notice, title: undefined },
      }),
    ).toEqual({ status: "unsupported" });
    expect(
      resolveV2ChatPart({ kind: "notice", data: { ...notice, tone: "loud" } }),
    ).toEqual({ status: "unsupported" });
  });

  it("rejects a payload that breaks a cross-field rule", () => {
    expect(
      resolveV2ChatPart({
        kind: "metric-tiles",
        data: {
          ...v2ChatSamplePayloads["metric-tiles"],
          approval: { approved: 5, decided: 2 },
        },
      }),
    ).toEqual({ status: "unsupported" });
  });

  it("never carries the payload in an unsupported result", () => {
    const result = resolveV2ChatPart({
      kind: "notice",
      data: { secret: "SECRET" },
    });

    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
});
