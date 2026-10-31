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

/** The Sourcing tab's Suspense fallback while its stored strategy loads. It
 * mirrors the chat screen: a list of chats with three placeholder rows beside
 * a transcript of two placeholder bubbles and the composer. Below the `lg`
 * breakpoint the list is the strip that opens it, as on the screen. */
export function SourcingSkeleton() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <section
      aria-busy="true"
      aria-label={t("chat.title")}
      className="flex min-w-0 flex-col gap-4"
    >
      <div
        aria-hidden="true"
        className="grid min-w-0 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]"
      >
        <div className="flex min-w-0 flex-col gap-2 lg:border-r lg:pr-4">
          <Skeleton className="h-11 w-full motion-reduce:animate-none lg:h-8" />
          {[0, 1, 2].map((row) => (
            <Skeleton
              className="h-11 w-full motion-reduce:animate-none max-lg:hidden lg:h-9"
              key={row}
            />
          ))}
        </div>
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4">
          <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl motion-reduce:animate-none" />
          <Skeleton className="h-16 w-full rounded-2xl motion-reduce:animate-none" />
          <Skeleton className="h-24 w-full rounded-xl motion-reduce:animate-none" />
        </div>
      </div>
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
