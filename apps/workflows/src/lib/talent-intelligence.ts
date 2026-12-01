import "server-only";

import type { WorkflowsConfig } from "@provena/config/workflows";

export type TalentIntelligenceProvider = "crustdata" | "exa" | "openai";

/**
 * PRO-750. A talent intelligence job spends money unattended, so a provider is available to it only
 * with the exact-`1` `TALENT_INTELLIGENCE_ENABLED` gate and that provider's own key. Neither alone
 * selects it, and the gate does not stand in for a key. With the gate off no job reserves spend,
 * so none makes a paid call; jobs that only compute from stored data run either way.
 */
export function isTalentIntelligenceProviderAvailable(
  config: Pick<
    WorkflowsConfig,
    | "crustDataApiKey"
    | "exaApiKey"
    | "openAiApiKey"
    | "talentIntelligenceEnabled"
  >,
  provider: TalentIntelligenceProvider,
): boolean {
  if (!config.talentIntelligenceEnabled) return false;
  switch (provider) {
    case "crustdata":
      return config.crustDataApiKey !== undefined;
    case "exa":
      return config.exaApiKey !== undefined;
    case "openai":
      return config.openAiApiKey !== undefined;
  }
}
