/**
 * The `{{key}}` placeholders each static landing template fills from its
 * message namespace. `landing-pages.test.ts` keeps these lists, the templates
 * and the catalogue in step.
 */
export const homeLandingMessageKeys = [
  "startSearch",
  "goBack",
  "introductionKicker",
  "introductionTitlePast",
  "introductionTitlePresent",
  "introductionTitleFuture",
  "introductionDescription",
  "engineTitle",
  "engineDescription",
  "engineInputs",
  "engineFit",
  "engineFitDetail",
  "engineWillingness",
  "engineWillingnessDetail",
  "engineDecisions",
  "engineDecisionsDetail",
  "engineName",
  "engineFormula",
  "engineOutput",
  "agentsTitle",
  "agentsDescription",
  "resultsTitle",
  "resultCostLabel",
  "resultCostNote",
  "resultSpeedLabel",
  "resultSpeedNote",
  "resultRetentionLabel",
  "resultRetentionNote",
  "resultsPricing",
  "closingTitle",
  "closingDescription",
  "closeSearch",
  "searchName",
  "searchEmail",
  "searchWebsite",
  "searchSubmitting",
  "searchReceived",
  "searchInvalid",
  "searchRateLimited",
  "searchUnavailable",
  "footerTagline",
  "privacyPolicy",
  "memberSignIn",
] as const;

export const intelligenceLandingMessageKeys = [
  "joinWaitlist",
  "goBack",
  "introductionDescription",
  "insightsCategory",
  "insightsMetric",
  "insightsDescription",
  "insightsCopyRequest",
  "engineTitle",
  "engineDescription",
  "predictionInputs",
  "predictionCareerPaths",
  "predictionRoleContext",
  "predictionTalentFlows",
  "predictionEngineTitle",
  "predictionPrompt",
  "closingTitle",
  "closeWaitlist",
  "waitlistName",
  "waitlistEmail",
  "waitlistWebsite",
  "waitlistSubmitting",
  "waitlistReceived",
  "waitlistInvalid",
  "waitlistRateLimited",
  "waitlistUnavailable",
  "footerTagline",
  "privacyPolicy",
  "memberSignIn",
] as const;

const placeholderPattern = /\{\{(\w+)\}\}/gu;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Replaces every `{{key}}` with its HTML-escaped message. A placeholder with no
 * message throws, so a missing key fails the request instead of shipping raw
 * template syntax.
 */
export function fillLandingTemplate(
  template: string,
  messages: Readonly<Record<string, string>>,
): string {
  return template.replaceAll(
    placeholderPattern,
    (_placeholder, key: string) => {
      const message = Object.hasOwn(messages, key) ? messages[key] : undefined;
      if (message === undefined) {
        throw new Error(`Landing template placeholder has no message: ${key}`);
      }
      return escapeHtml(message);
    },
  );
}

export function landingTemplatePlaceholders(
  template: string,
): readonly string[] {
  return [
    ...new Set(
      [...template.matchAll(placeholderPattern)].map((match) => match[1] ?? ""),
    ),
  ];
}
