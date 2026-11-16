import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRightIcon, MessageSquareIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CalibrationLabelsProvider } from "@/features/roles/components/calibration/calibration-labels";
import type { SourcingChatLandingView } from "@/features/roles/sourcing-chat-landing-view-model";

/**
 * The Role's Sourcing tab for a Member who gets the chat. There is no composer
 * and no list of old chats here: searching happens in the chat, so the tab
 * hands the Member over to it and keeps Calibration, which is Role-wide and
 * labels samples from every run. Server composition, as the old screen was.
 */
export function SourcingChatLanding({
  calibration,
  view,
}: Readonly<{
  /** The Calibration row, already inside a Suspense boundary of its own. */
  calibration: ReactNode;
  view: SourcingChatLandingView;
}>) {
  const t = useTranslations("Product.Role.sourcing.landing");

  return (
    <section
      aria-labelledby="sourcing-landing-title"
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4"
      data-slot="sourcing-chat-landing"
    >
      <Card>
        <CardHeader>
          <h2
            className="font-heading type-card-title font-semibold"
            id="sourcing-landing-title"
          >
            {t("title")}
          </h2>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col items-start gap-4">
          {view.kind === "archived" || view.kind === "locked" ? (
            <Alert role="status">
              <MessageSquareIcon aria-hidden="true" />
              <AlertDescription>{t(view.kind)}</AlertDescription>
            </Alert>
          ) : (
            <>
              <p className="type-body text-muted-foreground">
                {t("description")}
              </p>
              {view.kind === "start" && view.lookupFailed ? (
                <p className="type-body text-muted-foreground" role="status">
                  {t("unavailable")}
                </p>
              ) : null}
              <Link
                className={buttonVariants({ size: "lg" })}
                href={view.href}
                prefetch={false}
              >
                {view.kind === "continue" ? t("continue") : t("start")}
                <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
              </Link>
            </>
          )}
        </CardContent>
      </Card>
      <CalibrationLabelsProvider>{calibration}</CalibrationLabelsProvider>
    </section>
  );
}

/** The landing's place while the Role and the Member's chat are read. */
export function SourcingChatLandingSkeleton() {
  const t = useTranslations("Product.Role.sourcing.landing");

  return (
    <section
      aria-busy="true"
      aria-label={t("title")}
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4"
    >
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-48 motion-reduce:animate-none" />
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          <Skeleton className="h-4 w-full motion-reduce:animate-none" />
          <Skeleton className="h-9 w-64 motion-reduce:animate-none" />
        </CardContent>
      </Card>
    </section>
  );
}
