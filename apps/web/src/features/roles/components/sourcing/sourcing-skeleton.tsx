"use client";

import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/** The Sourcing tab's Suspense fallback while its stored strategy loads. */
export function SourcingSkeleton() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <section aria-label={t("chat.title")} aria-busy="true">
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("chat.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <span className="sr-only">{t("chat.title")}</span>
          {[0, 1, 2].map((row) => (
            <Skeleton
              key={row}
              className="h-10 w-full motion-reduce:animate-none"
              aria-hidden="true"
            />
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
