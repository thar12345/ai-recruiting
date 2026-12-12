import { getTranslations } from "next-intl/server";

import { landingPageResponse } from "@/features/landing/landing-page.server";
import { homeLandingMessageKeys } from "@/features/landing/landing-pages";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const t = await getTranslations("Product.Landing");
  return landingPageResponse(
    "index.html",
    Object.fromEntries(homeLandingMessageKeys.map((key) => [key, t(key)])),
  );
}
