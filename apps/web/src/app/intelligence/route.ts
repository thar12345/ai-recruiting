import { getTranslations } from "next-intl/server";

import { landingPageResponse } from "@/features/landing/landing-page.server";
import { intelligenceLandingMessageKeys } from "@/features/landing/landing-pages";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const t = await getTranslations("Product.IntelligenceLanding");
  return landingPageResponse(
    "intelligence/index.html",
    Object.fromEntries(
      intelligenceLandingMessageKeys.map((key) => [key, t(key)]),
    ),
  );
}
