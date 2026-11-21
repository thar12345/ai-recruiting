"use client";

import { useState } from "react";

import { CheckIcon, XIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import type { AutonomousSourcingReviewDecidedView } from "@/features/autonomous-sourcing/autonomous-sourcing-review-state";
import { cn } from "@/lib/utils";

import { AutonomousSourcingReviewDecision } from "./autonomous-sourcing-review-decision";
import type { AutonomousSourcingReviewSubmission } from "./autonomous-sourcing-review-decision";

const decisionBadges = {
  approved: { Icon: CheckIcon, key: "decided.approved", variant: "success" },
  rejected: { Icon: XIcon, key: "decided.rejected", variant: "secondary" },
} as const;

/**
 * The Role's last decisions, newest first. A decision is never edited, so a
 * rejection offers Approve instead, which makes a new decision that replaces it,
 * and an approval links to the Role's Ready pool, where the person now waits.
 */
export function AutonomousSourcingDecidedList({
  decided,
  onSubmit,
  pending,
  roleId,
}: Readonly<{
  decided: readonly AutonomousSourcingReviewDecidedView[];
  onSubmit: (submission: AutonomousSourcingReviewSubmission) => void;
  pending: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review");
  const [openResultId, setOpenResultId] = useState<string | null>(null);

  if (decided.length === 0) return null;

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-heading type-section-title font-semibold">
          {t("decided.title")}
        </h3>
        <p className="type-body text-muted-foreground">
          {t("decided.description")}
        </p>
      </div>
      <ul aria-label={t("decided.title")} className="flex flex-col gap-3">
        {decided.map((entry) => {
          const approved = entry.decision === "approved";
          const {
            Icon,
            key: decisionKey,
            variant,
          } = decisionBadges[entry.decision];
          return (
            <li
              className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3"
              key={entry.decisionId}
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 type-card-title break-words">
                  {entry.fullName}
                </p>
                <Badge variant={variant}>
                  <Icon aria-hidden="true" />
                  {t(decisionKey)}
                </Badge>
                {entry.rejectSample ? (
                  <Badge variant="outline">{t("aiRejected")}</Badge>
                ) : null}
              </div>
              {entry.quickPicks.length === 0 ? null : (
                <p className="type-body break-words">
                  {t("decided.reasons", {
                    reasons: entry.quickPicks
                      .map((pick) => t(`decision.picks.${pick}`))
                      .join(", "),
                  })}
                </p>
              )}
              {entry.note === null ? null : (
                <p className="type-body break-words whitespace-pre-wrap">
                  {t("decided.note", { note: entry.note })}
                </p>
              )}
              <p className="type-caption text-muted-foreground">
                {t("decided.by", {
                  date: new Date(entry.decidedAt),
                  name: entry.decidedByName,
                })}
              </p>
              {approved ? (
                <Link
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 w-full sm:w-fit",
                  )}
                  href={`/roles/${roleId}/outreach` as Route}
                >
                  {t("decided.readyPool")}
                </Link>
              ) : null}
              {entry.canApprove && openResultId !== entry.resultId ? (
                <Button
                  aria-label={t("decided.approveInsteadFor", {
                    name: entry.fullName,
                  })}
                  className="min-h-11 w-full sm:w-fit"
                  disabled={pending}
                  onClick={() => setOpenResultId(entry.resultId)}
                  type="button"
                  variant="outline"
                >
                  {t("decided.approveInstead")}
                </Button>
              ) : null}
              {entry.canApprove && openResultId === entry.resultId ? (
                <AutonomousSourcingReviewDecision
                  expectedDecisionId={entry.decisionId}
                  fullName={entry.fullName}
                  getDwellMs={() => null}
                  initialDecision="approved"
                  onCancel={() => setOpenResultId(null)}
                  onSubmit={onSubmit}
                  pending={pending}
                  resultId={entry.resultId}
                  roleId={roleId}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
