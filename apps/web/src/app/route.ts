import { readFile } from "node:fs/promises";
import path from "node:path";

import { getTranslations } from "next-intl/server";

import { landingDirectory } from "@/features/landing/landing-directory.server";
import { readActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const [template, member, t] = await Promise.all([
    readFile(path.join(landingDirectory, "index.html"), "utf8"),
    readActiveMember(),
    getTranslations("Product.Landing"),
  ]);
  const signedIn = member.status === "active";
  const label = (signedIn ? t("viewDashboard") : t("getStarted"))
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const destination = signedIn ? "/dashboard" : "/login";
  const html = template
    .replaceAll("{{accountPath}}", destination)
    .replaceAll("{{accountLabel}}", () => label);

  return new Response(html, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
