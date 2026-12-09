"use client";

import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * Production boundary for the separately owned Triage project. Sending may
 * retain reply facts and pending handoffs, but this route must not make fixture
 * threads, counts, classifications, or actions look operational before the
 * Triage consumer and persisted reads exist.
 */
export function TriageUnavailableScreen() {
  const t = useTranslations("Product.Triage");

  return (
    <section
      data-slot="triage-unavailable"
      className="min-h-full bg-background p-4 text-foreground md:p-6"
    >
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-1">
          <h1 className="font-display type-page-title font-normal tracking-page-title">
            {t("title")}
          </h1>
          <p className="type-body text-muted-foreground">
            {t("unavailable.description")}
          </p>
        </header>

        <Alert variant="warning" role="status">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>
            {t("unavailable.captureBoundary")}
          </AlertDescription>
        </Alert>
      </div>
    </section>
  );
}
