import { useTranslations } from "next-intl";

import {
  marketSignalFunctionKeys,
  type MarketOpennessSentence,
  type MarketOpennessSentenceTemplate,
  type MarketSignalFunctionKey,
} from "@provena/domain";

type CountedTemplate =
  | "headcount_fell"
  | "headcount_fell_percent"
  | "funding_stalled"
  | "cohort_vesting"
  | "raised_amount"
  | "raised"
  | "team_fell"
  | "open_jobs_fell"
  | "news_arrival_function_head";

// The sentences of a news signal that take no value, each key written out in full so that the
// catalogue-usage check can see it is reached.
const plainReasonKeys = {
  news_arrival_ceo: "reasons.news_arrival_ceo",
  news_deal_announced: "reasons.news_deal_announced",
  news_deal_completed: "reasons.news_deal_completed",
  news_exit_ceo: "reasons.news_exit_ceo",
  news_exit_founder: "reasons.news_exit_founder",
  news_exit_function_head: "reasons.news_exit_function_head",
  news_freeze_company_wide: "reasons.news_freeze_company_wide",
  news_freeze_partial: "reasons.news_freeze_partial",
  news_mandate_full_office: "reasons.news_mandate_full_office",
  news_mandate_hybrid_increase: "reasons.news_mandate_hybrid_increase",
  news_mandate_relocation: "reasons.news_mandate_relocation",
  news_scale_major: "reasons.news_scale_major",
  news_scale_notable: "reasons.news_scale_notable",
  news_scale_small: "reasons.news_scale_small",
  news_share_price_fall: "reasons.news_share_price_fall",
  news_strategy_pivot: "reasons.news_strategy_pivot",
  news_strategy_restructuring: "reasons.news_strategy_restructuring",
  news_strategy_scandal: "reasons.news_strategy_scandal",
  news_tender_announced: "reasons.news_tender_announced",
  news_tender_completed: "reasons.news_tender_completed",
  news_valuation_cut: "reasons.news_valuation_cut",
} as const satisfies Record<
  Exclude<MarketOpennessSentenceTemplate, CountedTemplate>,
  `reasons.${Exclude<MarketOpennessSentenceTemplate, CountedTemplate>}`
>;

function isSignalFunctionKey(value: unknown): value is MarketSignalFunctionKey {
  return (marketSignalFunctionKeys as readonly unknown[]).includes(value);
}

/**
 * Renders a reason's sentence in English from the catalogue, or null when a value it needs is
 * missing, so the screen shows the kind of the signal instead. The domain writes the template and
 * the values; the one value that is a team, `teamKey`, is shown as the team's name, never its key.
 * No model writes a sentence and nothing is joined by hand.
 */
export function useMarketOpennessSentence(): (
  sentence: MarketOpennessSentence,
) => string | null {
  const t = useTranslations("Product.MarketSignals");
  return (sentence) => {
    const { values } = sentence;
    const count = (name: string): number | null => {
      const value = values[name];
      return typeof value === "number" ? value : null;
    };
    switch (sentence.template) {
      case "headcount_fell": {
        const from = count("from");
        const to = count("to");
        const months = count("months");
        return from === null || to === null || months === null
          ? null
          : t("reasons.headcount_fell", { from, months, to });
      }
      case "headcount_fell_percent": {
        const percent = count("percent");
        const months = count("months");
        return percent === null || months === null
          ? null
          : t("reasons.headcount_fell_percent", { months, percent });
      }
      case "funding_stalled": {
        const percent = count("percent");
        const months = count("months");
        return percent === null || months === null
          ? null
          : t("reasons.funding_stalled", { months, percent });
      }
      case "cohort_vesting": {
        const percent = count("percent");
        const fromMonths = count("fromMonths");
        const toMonths = count("toMonths");
        return percent === null || fromMonths === null || toMonths === null
          ? null
          : t("reasons.cohort_vesting", { fromMonths, percent, toMonths });
      }
      case "raised_amount": {
        const amountUsd = count("amountUsd");
        const months = count("months");
        return amountUsd === null || months === null
          ? null
          : t("reasons.raised_amount", { amountUsd, months });
      }
      case "raised": {
        const months = count("months");
        return months === null ? null : t("reasons.raised", { months });
      }
      case "team_fell": {
        const from = count("from");
        const to = count("to");
        const months = count("months");
        const teamKey = values.teamKey;
        return from === null ||
          to === null ||
          months === null ||
          !isSignalFunctionKey(teamKey)
          ? null
          : t("reasons.team_fell", {
              from,
              months,
              team: t(`functions.${teamKey}`),
              to,
            });
      }
      case "open_jobs_fell": {
        const to = count("to");
        const average = count("average");
        const months = count("months");
        return to === null || average === null || months === null
          ? null
          : t("reasons.open_jobs_fell", { average, months, to });
      }
      case "news_arrival_function_head": {
        const teamKey = values.teamKey;
        return isSignalFunctionKey(teamKey)
          ? t("reasons.news_arrival_function_head", {
              team: t(`functions.${teamKey}`),
            })
          : null;
      }
      default:
        return t(plainReasonKeys[sentence.template]);
    }
  };
}
