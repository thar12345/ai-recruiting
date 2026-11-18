"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { SuppressedLabel } from "@/features/chat/components/suppressed-label";
import type {
  PackPanelRequirement,
  PackPanelRow,
} from "@/features/chat/pack-panel-contract";
import {
  packRowInitials,
  shortOnLabels,
} from "@/features/chat/pack-panel-view-model";
import { cn } from "@/lib/utils";

const currentValue = "true";
const rowBase =
  "flex w-full min-w-0 items-start gap-3 rounded-lg border border-transparent p-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50";
const rowSelected = "border-border bg-muted";
const decisionVariants = {
  approved: "success",
  rejected: "destructive",
} as const;

/**
 * The tab's candidates, one button each. The selected one is `aria-current`;
 * a near miss names what it falls short of in words under its name, and a
 * suppressed person is marked by a label, so neither rests on colour.
 */
export function PackCandidateList({
  onSelect,
  requirements,
  rows,
  selectedId,
  suppressedResultIds,
}: Readonly<{
  onSelect: (resultId: string) => void;
  requirements: readonly PackPanelRequirement[];
  rows: readonly PackPanelRow[];
  selectedId: string | null;
  suppressedResultIds: ReadonlySet<string>;
}>) {
  const t = useTranslations("Product.Chat.packPanel");
  const status = useTranslations(
    "Product.Role.sourcing.results.candidateStatus",
  );
  const format = useFormatter();
  return (
    <ul aria-label={t("listLabel")} className="flex min-w-0 flex-col gap-1">
      {rows.map((row) => {
        const short = shortOnLabels(row, requirements);
        const selected = row.resultId === selectedId;
        const rowClass = cn(rowBase, selected && rowSelected);
        const disposition =
          row.alsoIn?.decision ?? row.review?.reviewDisposition;
        return (
          <li key={row.resultId}>
            <button
              aria-current={selected ? currentValue : undefined}
              className={rowClass}
              data-result-id={row.resultId}
              onClick={() => onSelect(row.resultId)}
              type="button"
            >
              <Avatar aria-hidden="true" className="size-9">
                <AvatarImage
                  alt=""
                  referrerPolicy="no-referrer"
                  src={row.photoUrl ?? undefined}
                />
                <AvatarFallback className="bg-secondary text-secondary-foreground">
                  <span className="type-body font-semibold">
                    {packRowInitials(row.fullName)}
                  </span>
                </AvatarFallback>
              </Avatar>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="type-reading font-medium break-words">
                  {row.fullName}
                </span>
                <span className="type-body break-words text-muted-foreground">
                  {row.headline ?? row.currentTitle ?? ""}
                </span>
                {short.length === 0 ? null : (
                  <span className="type-body break-words text-muted-foreground">
                    {t("shortOn", { items: format.list(short) })}
                  </span>
                )}
                {disposition === "approved" || disposition === "rejected" ? (
                  <Badge
                    className="h-auto max-w-full rounded-xl py-0.5 text-left whitespace-normal"
                    size="lg"
                    variant={decisionVariants[disposition]}
                  >
                    {disposition === "approved"
                      ? status("approved")
                      : status("rejectedNoReason")}
                  </Badge>
                ) : null}
                {suppressedResultIds.has(row.resultId) ? (
                  <span className="mt-0.5 w-fit">
                    <SuppressedLabel />
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
