"use client";

import Link from "next/link";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { SourcingResultsReviewRunView } from "@/features/roles/sourcing-results-view-model";

/** Why a run's candidates cannot be decided, when they cannot: the Role is not
 * active, its Brain is not approved, or a newer search carried them forward. The
 * chat's cards and the pack panel say it in the same words. */
export function CardsBanner({
  review,
  roleId,
  threadId,
}: Readonly<{
  review: SourcingResultsReviewRunView;
  roleId: string;
  threadId: string | null;
}>) {
  const tc = useTranslations("Product.Role.sourcing.components.cards.banner");
  const linkClassName = "underline underline-offset-2";
  if (!review.roleActive) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("roleInactiveTitle")}</AlertTitle>
        <AlertDescription>{tc("roleInactive")}</AlertDescription>
      </Alert>
    );
  }
  if (!review.roleBrainApproved) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("roleBrainNotApprovedTitle")}</AlertTitle>
        <AlertDescription>
          {tc("roleBrainNotApproved")}
          <span className="block">
            <Link className={linkClassName} href={`/roles/${roleId}` as Route}>
              {tc("roleBrainLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  if (review.runSuperseded) {
    const newestHref = (
      threadId === null
        ? `/roles/${roleId}/sourcing`
        : `/roles/${roleId}/sourcing?thread=${threadId}`
    ) as Route;
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("supersededTitle")}</AlertTitle>
        <AlertDescription>
          {tc("superseded")}
          <span className="block">
            <Link className={linkClassName} href={newestHref}>
              {tc("supersededLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
