"use client";

import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

/** TS49's thread pane: nothing is selected. */
export function ThreadSelectPrompt() {
  const t = useTranslations("Product.Triage");
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyDescription>{t("thread.selectThread")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** TS51's thread pane: skeleton lines, marked busy for screen readers. */
export function ThreadLoading() {
  const t = useTranslations("Product.Triage");
  return (
    <div
      aria-busy="true"
      aria-label={t("thread.loading")}
      className="flex flex-col gap-3 p-4"
      role="status"
    >
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** TS53: the thread read failed; the list is unaffected. */
export function ThreadUnavailable({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("Product.Triage");
  return (
    <div className="p-4">
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t("states.threadUnavailable")}</AlertDescription>
        <AlertAction>
          <Button onClick={onRetry} size="sm" type="button" variant="outline">
            {t("states.tryAgain")}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

/** TS54: a thread that does not exist or the Member cannot see. */
export function ThreadNotFound({ backHref }: { backHref: Route }) {
  const t = useTranslations("Product.Triage");
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyDescription>{t("states.threadNotFound")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={backHref}
        >
          {t("states.backToTriage")}
        </Link>
      </EmptyContent>
    </Empty>
  );
}
