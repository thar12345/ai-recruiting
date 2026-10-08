import Link from "next/link";
import type { Route } from "next";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type {
  SourcingResultsPageQuery,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import type { Translate } from "./results-evidence";

export function ResultsPagination({
  query,
  view,
  href,
  navigate,
  t,
  busy,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  href: (page: number) => string;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
}>) {
  const { pagination } = view;
  const pageNumbers = Array.from(
    { length: pagination.totalPages },
    (_, index) => index + 1,
  );
  return (
    <nav
      aria-label={t("results.pagination.label")}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="type-caption text-muted-foreground" role="status">
        {t("results.pagination.range", {
          start: pagination.rangeStart,
          end: pagination.rangeEnd,
          total: pagination.totalCount,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {pagination.hasPrevious && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page - 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.previous")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.previous")}
          </Button>
        )}
        <label className="type-label" htmlFor="sourcing-results-page">
          {t("results.pagination.pageLabel")}
        </label>
        <Select
          items={pageNumbers.map((page) => ({
            value: String(page),
            label: String(page),
          }))}
          value={String(pagination.page)}
          disabled={pagination.totalPages === 0 || busy}
          onValueChange={(value) => navigate({ ...query, page: Number(value) })}
        >
          <SelectTrigger id="sourcing-results-page" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageNumbers.map((page) => (
              <SelectItem key={page} value={String(page)}>
                {page}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="type-caption text-muted-foreground">
          {t("results.pagination.ofPages", { pages: pagination.totalPages })}
        </span>
        {pagination.hasNext && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page + 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.next")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.next")}
          </Button>
        )}
      </div>
    </nav>
  );
}
