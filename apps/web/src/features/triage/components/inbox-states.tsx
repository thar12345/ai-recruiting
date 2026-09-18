"use client";

import type { TriageInboxTab } from "@provena/domain";
import { InboxIcon, SearchXIcon, TriangleAlertIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

import { useTriageRefresher } from "./triage-refresher";

const loadingRowKeys = ["1", "2", "3", "4", "5", "6"] as const;

/** TS51's list: six skeleton rows, marked busy for screen readers. */
export function InboxListLoading() {
  const t = useTranslations("Product.Triage.list");
  return (
    <div
      aria-busy="true"
      aria-label={t("loading")}
      data-triage-state="list-loading"
      role="status"
    >
      {loadingRowKeys.map((key) => (
        <div key={key} className="grid gap-2 border-b px-3 py-2.5">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      ))}
    </div>
  );
}

/** TS49. Not interested has a title alone. */
export function InboxTabEmpty({ tab }: Readonly<{ tab: TriageInboxTab }>) {
  const t = useTranslations("Product.Triage.list.empty");
  return (
    <Empty data-triage-state="tab-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t(`${tab}.title`)}</EmptyTitle>
        {tab === "not_interested" ? null : (
          <EmptyDescription>{t(`${tab}.description`)}</EmptyDescription>
        )}
      </EmptyHeader>
    </Empty>
  );
}

/** TS50: nothing anywhere. */
export function InboxEmpty() {
  const t = useTranslations("Product.Triage.list.empty.inbox");
  return (
    <Empty data-triage-state="inbox-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t("title")}</EmptyTitle>
        <EmptyDescription>{t("description")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** TS3. */
export function InboxNoResults({
  clearHref,
  search,
  tab,
}: Readonly<{ clearHref: Route; search: string; tab: TriageInboxTab }>) {
  const t = useTranslations("Product.Triage.list.empty");
  const { navigateList } = useTriageRefresher();
  return (
    <Empty data-triage-state="no-results">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t("noResults", { search, tab })}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Link
          href={clearHref}
          scroll={false}
          onNavigate={(event) => {
            event.preventDefault();
            navigateList(clearHref);
          }}
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          {t("clearSearch")}
        </Link>
      </EmptyContent>
    </Empty>
  );
}

/** TS52. The thread pane loads on its own, so only the list says this. */
export function InboxListUnavailable({
  onTryAgain,
}: Readonly<{ onTryAgain: () => void }>) {
  const t = useTranslations("Product.Triage.states");
  return (
    <div className="p-3" data-triage-state="list-unavailable">
      <Alert variant="warning">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center gap-2">
          <span>{t("listUnavailable")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onTryAgain}
          >
            {t("tryAgain")}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}
