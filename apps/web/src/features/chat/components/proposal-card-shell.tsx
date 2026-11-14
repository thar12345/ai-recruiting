"use client";

import { useId, type ReactNode } from "react";

import { CircleAlertIcon, ClockIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type ProposalCardShellProps = Readonly<{
  /** The proposed change, drawn by the caller. */
  children?: ReactNode;
  /** Where Confirm and Dismiss go; empty until a proposal can be confirmed. */
  actions?: ReactNode;
  /**
   * `ended` draws the change and how it ended, with no line saying it is
   * waiting; the caller says what happened in its children.
   */
  state: "ended" | "error" | "loading" | "pending";
}>;

/**
 * The frame every proposed change sits in: a named group with a heading, the
 * change itself, and a line saying that nothing happens until the Member
 * confirms. It is a group and not a landmark, so a transcript can hold any
 * number of proposals.
 */
export function ProposalCardShell({
  actions,
  children,
  state,
}: ProposalCardShellProps) {
  const t = useTranslations("Product.Chat");
  const headingId = useId();

  return (
    <Card
      aria-busy={state === "loading"}
      aria-labelledby={headingId}
      className="min-w-0 px-3"
      role="group"
      size="sm"
    >
      <p className="type-card-title font-semibold" id={headingId}>
        {t("proposal.heading")}
      </p>
      {state === "loading" ? (
        <div className="flex flex-col gap-2" role="status">
          <span className="sr-only">{t("toolResult.loading")}</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : null}
      {state === "error" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("proposal.errorTitle")}</AlertTitle>
          <AlertDescription>{t("proposal.errorDescription")}</AlertDescription>
        </Alert>
      ) : null}
      {state === "error" && actions !== undefined ? (
        <div className="flex flex-wrap gap-2">{actions}</div>
      ) : null}
      {state === "ended" ? (
        <>
          {children}
          {actions === undefined ? null : (
            <div className="flex flex-wrap gap-2">{actions}</div>
          )}
        </>
      ) : null}
      {state === "pending" ? (
        <>
          {children}
          <p className="flex items-center gap-1.5 type-caption text-muted-foreground">
            <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {t("proposal.waiting")}
          </p>
          {actions === undefined ? null : (
            <div className="flex flex-wrap gap-2">{actions}</div>
          )}
        </>
      ) : null}
    </Card>
  );
}
