import Link from "next/link";
import type { Route } from "next";

import { LinkPendingHint } from "@/components/product/navigation-pending";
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
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  href: (page: number) => string;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
}>) {
  const { pagination } = view;
  const pageNumbers = Array.from(
    { length: pagination.totalPages },
    (_, index) => index + 1,
  );
  const pageSizeItems = ([25, 50, 100] as const).map((size) => ({
    value: String(size),
    label: String(size),
  }));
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <label className="type-label" htmlFor="sourcing-results-size">
            {t("results.filters.pageSize")}
          </label>
          <Select
            items={pageSizeItems}
            value={String(query.pageSize)}
            onValueChange={(value) =>
              navigate({
                ...query,
                page: 1,
                pageSize: Number(value) as SourcingResultsPageQuery["pageSize"],
              })
            }
          >
            <SelectTrigger id="sourcing-results-size" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {pageSizeItems.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pagination.hasPrevious ? (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={href(pagination.page - 1) as Route}
              prefetch={false}
              scroll={false}
            >
              {t("results.pagination.previous")}
              <LinkPendingHint />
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
            value={String(query.page)}
            disabled={pagination.totalPages === 0}
            onValueChange={(value) =>
              navigate({ ...query, page: Number(value) })
            }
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
          {pagination.hasNext ? (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={href(pagination.page + 1) as Route}
              prefetch={false}
              scroll={false}
            >
              {t("results.pagination.next")}
              <LinkPendingHint />
            </Link>
          ) : (
            <Button disabled size="sm" type="button" variant="outline">
              {t("results.pagination.next")}
            </Button>
          )}
        </div>
      </div>
    </nav>
  );
}
