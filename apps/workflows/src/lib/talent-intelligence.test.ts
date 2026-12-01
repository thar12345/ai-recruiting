import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  isTalentIntelligenceProviderAvailable,
  type TalentIntelligenceProvider,
} from "./talent-intelligence";

const keys = {
  crustDataApiKey: "synthetic-crust-key",
  exaApiKey: "synthetic-exa-key",
  openAiApiKey: "synthetic-openai-key",
} as const;
const providers: readonly TalentIntelligenceProvider[] = [
  "crustdata",
  "exa",
  "openai",
];

describe("isTalentIntelligenceProviderAvailable", () => {
  it.each(providers)(
    "makes %s available with the gate and its own key",
    (provider) => {
      expect(
        isTalentIntelligenceProviderAvailable(
          { ...keys, talentIntelligenceEnabled: true },
          provider,
        ),
      ).toBe(true);
    },
  );

  it.each(providers)(
    "keeps %s off while the gate is closed, whatever keys are set",
    (provider) => {
      expect(
        isTalentIntelligenceProviderAvailable(
          { ...keys, talentIntelligenceEnabled: false },
          provider,
        ),
      ).toBe(false);
      expect(
        isTalentIntelligenceProviderAvailable(
          { talentIntelligenceEnabled: false },
          provider,
        ),
      ).toBe(false);
    },
  );

  it.each(providers)("keeps %s off with the gate and no key", (provider) => {
    expect(
      isTalentIntelligenceProviderAvailable(
        { talentIntelligenceEnabled: true },
        provider,
      ),
    ).toBe(false);
  });

  it("needs the named provider's key and no other", () => {
    expect(
      isTalentIntelligenceProviderAvailable(
        {
          exaApiKey: keys.exaApiKey,
          openAiApiKey: keys.openAiApiKey,
          talentIntelligenceEnabled: true,
        },
        "crustdata",
      ),
    ).toBe(false);
    expect(
      isTalentIntelligenceProviderAvailable(
        {
          crustDataApiKey: keys.crustDataApiKey,
          talentIntelligenceEnabled: true,
        },
        "exa",
      ),
    ).toBe(false);
    expect(
      isTalentIntelligenceProviderAvailable(
        {
          crustDataApiKey: keys.crustDataApiKey,
          talentIntelligenceEnabled: true,
        },
        "openai",
      ),
    ).toBe(false);
  });

  it("is independent of the market refresh gate", () => {
    expect(
      isTalentIntelligenceProviderAvailable(
        {
          ...keys,
          marketRefreshEnabled: true,
          talentIntelligenceEnabled: false,
        } as Parameters<typeof isTalentIntelligenceProviderAvailable>[0],
        "exa",
      ),
    ).toBe(false);
  });
});
