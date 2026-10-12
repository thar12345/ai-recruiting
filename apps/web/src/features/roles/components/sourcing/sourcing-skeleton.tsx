"use client";

import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SourcingStep } from "@/features/roles/sourcing-step-view-model";

/** The Sourcing tab's Suspense fallback while its stored strategy loads. It
 * mirrors the workspace shell: the two step pills, then the panel of the step
 * the URL names (Set up when it names none). */
export function SourcingSkeleton({
  step = null,
}: Readonly<{ step?: SourcingStep | null }>) {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <section
      aria-label={t("chat.title")}
      aria-busy="true"
      className="flex min-w-0 flex-col gap-4"
    >
      <div aria-hidden="true" className="flex flex-wrap items-center gap-1">
        {[0, 1].map((pill) => (
          <Skeleton
            className="h-8 w-40 motion-reduce:animate-none"
            key={pill}
          />
        ))}
      </div>
      {step === "review" ? (
        <SourcingResultsSkeleton />
      ) : (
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
      )}
    </section>
  );
}

/** F6's results table Suspense fallback -- its own boundary so a slow
 * results read never blocks the strategy or checklist card above it. */
export function SourcingResultsSkeleton() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <section aria-busy="true" aria-label={t("results.title")}>
      <Card className="min-w-0" size="sm">
        <CardHeader>
          <CardTitle>{t("results.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <span className="sr-only">{t("results.title")}</span>
          {[0, 1, 2].map((row) => (
            <Skeleton
              aria-hidden="true"
              className="h-10 w-full motion-reduce:animate-none"
              key={row}
            />
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
