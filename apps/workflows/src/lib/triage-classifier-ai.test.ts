// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableMessageDrafter } from "@provena/integrations/triage/openai-message-drafter";
import { unavailableReplyClassifier } from "@provena/integrations/triage/openai-reply-classifier";

import {
  createTriageClassifierAiPort,
  createTriageMessageDrafterAiPort,
  isTriageClassifierAvailable,
  requestTriageClassificationForArrivedContent,
} from "./triage-classifier-ai";

const correlationId = "00000000-0000-4000-8000-000000000801";
const messageId = "00000000-0000-4000-8000-000000000802";

describe("Triage classifier production selection", () => {
  it("defaults unavailable even with the shared key", () => {
    const config = {
      openAiApiKey: "synthetic-not-used",
      triageClassifierEnabled: false,
    };
    expect(isTriageClassifierAvailable(config)).toBe(false);
    expect(createTriageClassifierAiPort(config)).toBe(
      unavailableReplyClassifier,
    );
  });

  it("remains unavailable with the gate on but no key", () => {
    const config = { triageClassifierEnabled: true };
    expect(isTriageClassifierAvailable(config)).toBe(false);
    expect(createTriageClassifierAiPort(config)).toBe(
      unavailableReplyClassifier,
    );
  });

  it("selects the adapter only with the exact gate and key", () => {
    const config = {
      openAiApiKey: "synthetic-not-used",
      triageClassifierEnabled: true,
    };
    expect(isTriageClassifierAvailable(config)).toBe(true);
    expect(createTriageClassifierAiPort(config)).not.toBe(
      unavailableReplyClassifier,
    );
  });
});

describe("content-arrived hook availability", () => {
  function port() {
    return {
      listRepliesDueForClassification: vi.fn().mockResolvedValue([messageId]),
      requestReplyClassification: vi
        .fn()
        .mockResolvedValue({ outcome: "not_enabled" }),
    };
  }

  it.each([
    [{ triageClassifierEnabled: true }, false],
    [
      { openAiApiKey: "synthetic-not-used", triageClassifierEnabled: false },
      false,
    ],
    [
      { openAiApiKey: "synthetic-not-used", triageClassifierEnabled: true },
      true,
    ],
  ])(
    "tells the database the classifier is on only with gate and key (%j)",
    async (config, expected) => {
      const store = port();

      await requestTriageClassificationForArrivedContent(
        config,
        store,
        correlationId,
      );

      expect(store.listRepliesDueForClassification).toHaveBeenCalledWith({
        classifierEnabled: expected,
        limit: 50,
      });
      expect(store.requestReplyClassification).toHaveBeenCalledWith({
        classifierEnabled: expected,
        correlationId,
        messageId,
        triggerKind: "content_arrived",
      });
    },
  );
});

describe("Triage message drafter production selection", () => {
  it.each([
    [{ openAiApiKey: "synthetic-not-used", triageClassifierEnabled: false }],
    [{ triageClassifierEnabled: true }],
  ])("holds the unavailable drafter without gate and key (%j)", (config) => {
    expect(createTriageMessageDrafterAiPort(config)).toBe(
      unavailableMessageDrafter,
    );
  });

  it("selects the adapter only with the exact gate and key", () => {
    expect(
      createTriageMessageDrafterAiPort({
        openAiApiKey: "synthetic-not-used",
        triageClassifierEnabled: true,
      }),
    ).not.toBe(unavailableMessageDrafter);
  });
});
