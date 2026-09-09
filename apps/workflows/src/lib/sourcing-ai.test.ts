// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { unavailableCandidateScorer } from "@provena/application";

vi.mock("server-only", () => ({}));

import { createSourcingAiPorts } from "./sourcing-ai";

describe("A5 candidate scoring production selection", () => {
  it("defaults unavailable even when the shared key exists", () => {
    expect(
      createSourcingAiPorts({
        a5CandidateScoringAiEnabled: false,
        openAiApiKey: "synthetic-not-used",
      }).scorer,
    ).toBe(unavailableCandidateScorer);
  });

  it("remains unavailable when the gate is on without a key", () => {
    expect(
      createSourcingAiPorts({ a5CandidateScoringAiEnabled: true }).scorer,
    ).toBe(unavailableCandidateScorer);
  });

  it("selects a configured scorer only with gate and key", () => {
    const scorer = createSourcingAiPorts({
      a5CandidateScoringAiEnabled: true,
      openAiApiKey: "synthetic-not-used",
    }).scorer;
    expect(scorer).not.toBe(unavailableCandidateScorer);
    expect(scorer).toMatchObject({ configured: true, provider: "openai" });
  });
});
