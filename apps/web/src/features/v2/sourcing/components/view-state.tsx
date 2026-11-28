import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

/** The heading and one-line purpose that open each Sourcing view. */
export function ViewHeading({
  action,
  description,
  title,
}: Readonly<{
  action?: ReactNode;
  description?: string;
  title: string;
}>) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex max-w-3xl flex-col gap-1">
        <h2 className="type-v2-section-title">{title}</h2>
        {description === undefined ? null : (
          <p className="text-v2-muted-foreground">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

/** A grey skeleton for a view that is still loading. */
export function ViewLoading() {
  const t = useTranslations("V2.Sourcing.view");

  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{t("loading")}</span>
      <div
        aria-hidden="true"
        className="h-7 w-48 animate-pulse rounded-full bg-v2-track motion-reduce:animate-none"
      />
      <div
        aria-hidden="true"
        className="h-40 animate-pulse rounded-[1rem] bg-v2-track motion-reduce:animate-none"
      />
      <div
        aria-hidden="true"
        className="h-40 animate-pulse rounded-[1rem] bg-v2-track motion-reduce:animate-none"
      />
    </div>
  );
}

/** A view that could not load, with the one thing to do about it. */
export function ViewUnavailable({
  onRetry,
}: Readonly<{ onRetry: () => void }>) {
  const t = useTranslations("V2.Sourcing.view");

  return (
    <V2Card className="flex flex-col items-start gap-3 px-5 py-6">
      <p role="alert" className="font-semibold">
        {t("unavailable")}
      </p>
      <V2PillButton variant="secondary" onClick={onRetry}>
        {t("retry")}
      </V2PillButton>
    </V2Card>
  );
}
