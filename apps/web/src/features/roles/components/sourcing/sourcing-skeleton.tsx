"use client";

import { useTranslations } from "next-intl";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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

/** The Review step's results Suspense fallback -- its own boundary so a slow
 * results read never blocks the step switch above it. */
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

/** The Calibration card's Suspense fallback. Its heading and description are
 * fixed copy, so they are drawn as they will be and only the body waits; the
 * body holds the height of the card's shortest state, so the card arriving
 * below the results does not push anything it sits under. */
export function CalibrationCardSkeleton() {
  const t = useTranslations("Product.Role.sourcing.calibration");

  return (
    <section aria-busy="true" aria-label={t("title")} className="min-w-0">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="type-section-title">
            <h2>{t("title")}</h2>
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Skeleton
            aria-hidden="true"
            className="min-h-36 w-full motion-reduce:animate-none"
          />
        </CardContent>
      </Card>
    </section>
  );
}

/** PRO-462. The LinkedIn imports card's Suspense fallback: its heading and
 * description are fixed copy, so only the body waits. */
export function LinkedInImportCardSkeleton() {
  const t = useTranslations("Product.Role.sourcing.linkedinImport.card");

  return (
    <section aria-busy="true" aria-label={t("title")} className="min-w-0">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="type-section-title">
            <h2>{t("title")}</h2>
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Skeleton
            aria-hidden="true"
            className="min-h-24 w-full motion-reduce:animate-none"
          />
        </CardContent>
      </Card>
    </section>
  );
}

/** The detail pane's place for a profile that is still being read. It holds
 * a fixed height, so the decision controls below it do not move when the
 * profile arrives. It is only the picture: the pane's own live region says
 * the profile is loading, because a region that appears already holding its
 * text is not reliably announced. */
export function CandidateProfileSkeleton() {
  return (
    <div aria-busy="true">
      <Skeleton
        aria-hidden="true"
        className="h-48 w-full motion-reduce:animate-none"
      />
    </div>
  );
}
