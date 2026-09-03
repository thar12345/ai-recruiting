"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { CompanySendingDomainSnapshot } from "@provena/application";

import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";

/**
 * The Company's sending register (screen `2k`).
 *
 * Read-only by design. Setup belongs to a Role, and a Company page has no Role
 * in context, so a Role sets up from its Outreach tab and this card records
 * what exists.
 *
 * Naming the Role and the person is the point: a domain belongs to exactly one
 * Role and every mailbox on it sends as a different person, so this is the one
 * place a CPL sees the whole client's sending footprint at once.
 */
function warmupVariant(status: string) {
  return status === "ready" ? ("success" as const) : ("warning" as const);
}

export function CompanySendingRegister({
  domains,
}: Readonly<{ domains: readonly CompanySendingDomainSnapshot[] }>) {
  const t = useTranslations("Product.Company.infrastructure");
  const format = useFormatter();

  if (domains.length === 0) {
    return (
      <Empty className="min-h-28 border">
        <EmptyHeader>
          <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {domains.map((domain) => (
        <div key={domain.domainId} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">{domain.domainName}</span>
              {domain.orderedAt === null ? null : (
                <span className="text-xs text-muted-foreground">
                  {t("ordered", {
                    date: format.dateTime(domain.orderedAt, "shortDate"),
                  })}
                </span>
              )}
            </div>
          </div>
          {domain.inboxes.length === 0 ? null : <Separator />}
          <div className="flex flex-col gap-3">
            {domain.inboxes.map((inbox) => (
              <div
                key={inbox.inboxId}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{inbox.email}</span>
                  <span className="text-xs text-muted-foreground">
                    {t("heldBy", { role: inbox.holdingRoleTitle })}
                  </span>
                  {inbox.safeToSendAt === null ? null : (
                    <span className="text-xs text-muted-foreground">
                      {t("safeDate", {
                        date: format.dateTime(inbox.safeToSendAt, "shortDate"),
                      })}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={warmupVariant(inbox.warmupStatus)}>
                    {inbox.warmupStatus === "ready"
                      ? t("warmed")
                      : t("warming")}
                  </Badge>
                  {/*
                    The person, not a cap. Every mailbox sends the same number a
                    day under Provena's policy, so a per-mailbox cap badge here
                    carried no information and could disagree with the Outreach
                    tab; who a mailbox sends as is what differs between them.
                  */}
                  <Badge variant="outline">
                    {t("sendsAs", {
                      person: `${inbox.firstName} ${inbox.lastName}`,
                    })}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
