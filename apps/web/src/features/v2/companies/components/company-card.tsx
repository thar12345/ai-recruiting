import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import {
  sampleActiveRoleCount,
  type SampleCompanyCard,
} from "../../sample-data/companies";
import { CompanyLogo } from "./company-logo";

/** One client company: who they are, how far setup has got and their size. */
export function CompanyCard({ card }: Readonly<{ card: SampleCompanyCard }>) {
  const t = useTranslations("V2.Companies.card");
  const rounds = useTranslations("Product.Common.fundingRounds");
  const table = useTranslations("Product.Companies.table");
  const nameId = useId();
  const opensId = useId();
  const settingUp = card.setup === "settingUp";

  return (
    <li>
      <article aria-labelledby={nameId}>
        <V2Card dashed={settingUp} className="flex flex-col gap-4 p-5">
          <div className="flex items-center gap-3">
            <CompanyLogo
              logoSrc={card.logoSrc}
              name={card.name}
              tone={settingUp ? "settingUp" : "active"}
            />
            <div className="min-w-0 grow">
              <h2 id={nameId} className="type-v2-section-title wrap-anywhere">
                {card.companyId === null ? (
                  card.name
                ) : (
                  <Link
                    href={v2Href(v2Routes.sourcing, {
                      company: card.companyId,
                    })}
                    aria-describedby={opensId}
                    className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
                  >
                    {card.name}
                  </Link>
                )}
              </h2>
              {card.companyId === null ? null : (
                <span id={opensId} className="sr-only">
                  {t("opensSourcing")}
                </span>
              )}
              <span className="wrap-anywhere text-v2-muted-foreground">
                {card.domain ?? table("noDomain")}
              </span>
            </div>
            <V2Tag tone={settingUp ? "neutral" : "positive"}>
              {settingUp
                ? t("settingUp")
                : t("activeRoles", {
                    count:
                      card.companyId === null
                        ? 0
                        : sampleActiveRoleCount(card.companyId),
                  })}
            </V2Tag>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-v2-border pt-3.5">
            <dt className="text-v2-muted-foreground">
              {t("fields.connector")}
            </dt>
            <dd>
              {card.connector.state === "connected" ? (
                t("connected", {
                  connector: t(`connectorName.${card.connector.kind}`),
                })
              ) : card.connector.state === "inactive" ? (
                t("accessRemoved", {
                  connector: t(`connectorName.${card.connector.kind}`),
                })
              ) : (
                <>
                  <V2Tag tone="warning">{t("notConnected")}</V2Tag>
                  {card.connector.state === "invited" ? (
                    <> {t("inviteSent")}</>
                  ) : null}
                </>
              )}
            </dd>
            <dt className="text-v2-muted-foreground">{t("fields.brain")}</dt>
            <dd>
              {card.brain === null
                ? t("waitingForContext")
                : t("brainVersion", {
                    version: card.brain.version,
                    days: card.brain.updatedDaysAgo,
                  })}
            </dd>
            <dt className="text-v2-muted-foreground">{t("fields.slack")}</dt>
            <dd className="wrap-anywhere">
              {card.slackChannel ?? t("notSetUp")}
            </dd>
            <dt className="text-v2-muted-foreground">{t("fields.size")}</dt>
            <dd>
              {card.size === null
                ? t("notKnown")
                : t("size", {
                    headcount: card.size.headcount,
                    round: rounds(card.size.round),
                  })}
            </dd>
          </dl>
        </V2Card>
      </article>
    </li>
  );
}
