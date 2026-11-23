"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

/** Reads the screen again. The only control the read-only screens have besides their disclosures. */
export function MarketSignalsRetry() {
  const t = useTranslations("Product.MarketSignals");
  const router = useRouter();

  return (
    <Button onClick={() => router.refresh()} type="button" variant="outline">
      {t("tryAgain")}
    </Button>
  );
}
