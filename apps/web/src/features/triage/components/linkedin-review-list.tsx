"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import type { LinkedInReviewListData } from "../linkedin-review-data";
import type { LinkedInReviewRowView } from "../linkedin-review-view-model";
import { triageHref, type TriageSearchQuery } from "../triage-search-params";

/** A review row carries this attribute, so the panel knows it was pressed. */
export const linkedInReviewRowSelector = "[data-linkedin-review-row]";

/**
 * Unmatched's LinkedIn group, above the email rows. A row names the polled
 * Role and never the message: the body is read only by the resolution panel.
 * Nothing is drawn when no review is pending; a failed read says so rather
 * than reading as none.
 */
export function LinkedInReviewList({
  data,
  query,
}: Readonly<{ data: LinkedInReviewListData; query: TriageSearchQuery }>) {
  const t = useTranslations("Product.Triage.linkedinReview");
  if (data.status === "not_found") return null;
  if (data.status === "unavailable") {
    return (
      <p
        className="border-b px-3 py-2 type-caption text-muted-foreground"
        role="status"
      >
        {t("unavailable")}
      </p>
    );
  }
  const { rows, truncated } = data.view;
  if (rows.length === 0) return null;
  return (
    <div className="min-w-0" data-slot="linkedin-review-list">
      <h2 className="sticky top-0 z-10 truncate border-b bg-card px-3 py-1.5 type-table-heading text-muted-foreground uppercase">
        {t("groupTitle")}
      </h2>
      <p className="border-b px-3 py-1.5 type-caption text-muted-foreground">
        {t("groupDescription")}
      </p>
      <ul className="min-w-0">
        {rows.map((row) => (
          <li key={row.observationId} className="min-w-0">
            <LinkedInReviewRow
              query={query}
              row={row}
              selected={row.observationId === query.reviewId}
            />
          </li>
        ))}
      </ul>
      {truncated ? (
        <p className="border-b px-3 py-2 type-caption text-muted-foreground">
          {t("truncated")}
        </p>
      ) : null}
    </div>
  );
}

function LinkedInReviewRow({
  query,
  row,
  selected,
}: Readonly<{
  query: TriageSearchQuery;
  row: LinkedInReviewRowView;
  selected: boolean;
}>) {
  const t = useTranslations("Product.Triage.linkedinReview");
  const format = useFormatter();
  const at = new Date(row.occurredAt);
  return (
    <Link
      aria-current={selected ? "true" : undefined}
      className={cn(
        "grid min-w-0 gap-1 border-b px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
        selected
          ? "bg-secondary text-secondary-foreground"
          : "hover:bg-muted dark:hover:bg-muted/50",
      )}
      data-linkedin-review-row={row.observationId}
      href={triageHref({
        ...query,
        reviewId: row.observationId,
        tab: "unmatched",
        threadId: null,
      })}
      scroll={false}
    >
      <span className="flex min-w-0 items-center gap-2 type-body">
        <span className="min-w-0 flex-1 truncate font-semibold">
          {row.candidateName?.trim() ? row.candidateName : t("row.unnamed")}
        </span>{" "}
        {Number.isNaN(at.getTime()) ? null : (
          <time
            className="shrink-0 type-caption text-muted-foreground"
            dateTime={at.toISOString()}
          >
            {format.dateTime(at, "dayMonthTime")}
          </time>
        )}
      </span>{" "}
      <span className="flex min-w-0 flex-wrap items-center gap-2 type-body">
        <Badge variant="outline" className="shrink-0">
          {t("row.linkedin")}
        </Badge>{" "}
        <Badge variant="warning" className="shrink-0">
          {t("row.needsReview")}
        </Badge>{" "}
        <span className="min-w-0 truncate text-muted-foreground">
          {t("row.placement", {
            company: row.companyName,
            role: row.roleTitle,
          })}
        </span>
      </span>
    </Link>
  );
}
