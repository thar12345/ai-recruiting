import { readFile } from "node:fs/promises";
import path from "node:path";

import { getTranslations } from "next-intl/server";

import { landingDirectory } from "@/features/landing/landing-directory.server";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const [template, t] = await Promise.all([
    readFile(path.join(landingDirectory, "index.html"), "utf8"),
    getTranslations("Product.Landing"),
  ]);
  const messages = {
    accountLabel: t("memberSignIn"),
    privacyPolicy: t("privacyPolicy"),
    goBack: t("goBack"),
    introductionDescription: t("introductionDescription"),
    insightsCategory: t("insightsCategory"),
    insightsMetric: t("insightsMetric"),
    insightsDescription: t("insightsDescription"),
    insightsCopyRequest: t("insightsCopyRequest"),
    engineTitle: t("engineTitle"),
    engineDescription: t("engineDescription"),
    predictionInputs: t("predictionInputs"),
    predictionCareerPaths: t("predictionCareerPaths"),
    predictionRoleContext: t("predictionRoleContext"),
    predictionTalentFlows: t("predictionTalentFlows"),
    predictionEngineTitle: t("predictionEngineTitle"),
    predictionPrompt: t("predictionPrompt"),
    closingTitle: t("closingTitle"),
    footerTagline: t("footerTagline"),
    joinWaitlist: t("joinWaitlist"),
    closeWaitlist: t("closeWaitlist"),
    waitlistName: t("waitlistName"),
    waitlistEmail: t("waitlistEmail"),
    waitlistWebsite: t("waitlistWebsite"),
    waitlistSubmitting: t("waitlistSubmitting"),
    waitlistReceived: t("waitlistReceived"),
    waitlistInvalid: t("waitlistInvalid"),
    waitlistRateLimited: t("waitlistRateLimited"),
    waitlistUnavailable: t("waitlistUnavailable"),
  };
  let html = template;
  for (const [key, message] of Object.entries(messages)) {
    const escaped = message
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
    html = html.replaceAll(`{{${key}}}`, () => escaped);
  }

  return new Response(html, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
