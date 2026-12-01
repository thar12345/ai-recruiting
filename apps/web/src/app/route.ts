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
    searchRequestSubmitting: t("searchRequestSubmitting"),
    searchRequestReceived: t("searchRequestReceived"),
    searchRequestInvalid: t("searchRequestInvalid"),
    searchRequestRateLimited: t("searchRequestRateLimited"),
    searchRequestUnavailable: t("searchRequestUnavailable"),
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
