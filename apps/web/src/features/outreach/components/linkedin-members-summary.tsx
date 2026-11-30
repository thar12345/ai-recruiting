"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { linkedInMemberStages, linkedInMemberHolds } from "@provena/domain";
import type { LinkedInMembersSummaryView } from "../linkedin-member-view";

/** The open sender incident behind this Role's `sender_unavailable` hold, if one is known. */
export type LinkedInSenderIncidentLink = Readonly<{
  roleId: string;
  senderAccountId: string;
  senderFullName: string;
}>;
const SenderIncidentLink = createContext<LinkedInSenderIncidentLink | null>(
  null,
);
/** Shares the Role's sender incident with the Members summary. */
export function LinkedInSenderIncidentProvider({
  incident,
  children,
}: {
  incident: LinkedInSenderIncidentLink | null;
  children: ReactNode;
}) {
  return (
    <SenderIncidentLink.Provider value={incident}>
      {children}
    </SenderIncidentLink.Provider>
  );
}
export function LinkedInMembersSummary({
  data,
}: {
  data: LinkedInMembersSummaryView | undefined;
}) {
  const t = useTranslations("Product.Outreach.members.linkedin");
  const incident = useContext(SenderIncidentLink);
  if (!data) return null;
  if (data.status === "unavailable")
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("unavailable")}
      </p>
    );
  if (data.summary.totalMembers === 0) return null;
  return (
    <section
      aria-label={t("summaryTitle")}
      className="space-y-2 rounded-lg border p-3"
    >
      <h4 className="type-label font-medium">{t("summaryTitle")}</h4>
      <p className="text-sm text-muted-foreground">{t("summaryDescription")}</p>
      <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm">
        {linkedInMemberStages
          .filter((stage) => data.summary.stageCounts[stage] > 0)
          .map((stage) => (
            <li key={stage}>
              {t("summaryCount", {
                count: data.summary.stageCounts[stage],
                stage: t(`stages.${stage}`),
              })}
            </li>
          ))}
      </ul>
      {linkedInMemberHolds.some((hold) => data.summary.holdCounts[hold] > 0) ? (
        <>
          <p className="text-sm font-medium">{t("holdTitle")}</p>
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {linkedInMemberHolds
              .filter((hold) => data.summary.holdCounts[hold] > 0)
              .map((hold) => (
                <li key={hold}>
                  {t("holdCount", {
                    count: data.summary.holdCounts[hold],
                    hold: t(`holds.${hold}`),
                  })}
                </li>
              ))}
          </ul>
          {incident !== null &&
          data.summary.holdCounts.sender_unavailable > 0 ? (
            <Link
              className="text-sm underline underline-offset-4"
              data-linkedin-sender-incident-link
              href={
                `/roles/${incident.roleId}/outreach?linkedinReconnect=${incident.senderAccountId}#linkedin-setup` as Route
              }
            >
              {t("senderIncidentLink", { name: incident.senderFullName })}
            </Link>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
