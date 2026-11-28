"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";

import { CompanyLogo } from "@/features/v2/companies/components/company-logo";
import { v2PillVariants } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import type { CompanyCardData } from "./schema";

type BrainItem = Extract<
  CompanyCardData,
  { state: "ready" }
>["brainItems"][number];

function BrainItemRow({ item }: Readonly<{ item: BrainItem }>) {
  const t = useTranslations("V2.Chat.parts.companyCard.brain");
  const format = useFormatter();
  const source =
    item.addedAt === null
      ? item.source
      : t("sourceDated", {
          document: item.source,
          date: format.dateTime(new Date(item.addedAt), "dayMonth"),
        });

  return (
    <li className="relative type-v2-body wrap-anywhere">
      <span className="font-semibold">
        {t("topicLabel", { topic: t(`topic.${item.topic}`) })}
      </span>{" "}
      {item.text}{" "}
      <span aria-hidden="true" className="text-v2-muted-foreground">
        {t("separator")}
      </span>{" "}
      <span className="type-v2-small text-v2-muted-foreground">
        <span className="sr-only">{t("sourceLabel")} </span>
        {source}
      </span>
    </li>
  );
}

/**
 * One client company: who it is, its facts and, once its Company Brain is
 * built, the top things the Brain holds with where each came from.
 */
export function CompanyCardPart({
  actions,
  data,
}: V2ChatPartProps<CompanyCardData>) {
  const t = useTranslations("V2.Chat.parts.companyCard");
  const id = useId();
  const nameId = `${id}-name`;
  const brainId = `${id}-brain`;
  const settingUp = data.state === "settingUp";

  return (
    <article aria-labelledby={nameId} data-state={data.state}>
      <V2ChatCard dashed={settingUp} className="gap-4">
        <div className="flex items-start gap-3">
          <CompanyLogo logoSrc={null} name={data.name} tone="active" />
          <div className="min-w-0 grow">
            <p className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
              {t("label")}
            </p>
            <h3 id={nameId} className="type-v2-section-title wrap-anywhere">
              {data.name}
            </h3>
            {data.domain === null ? null : (
              <p className="type-v2-small wrap-anywhere text-v2-muted-foreground">
                {data.domain}
              </p>
            )}
          </div>
          <V2Tag tone={settingUp ? "neutral" : "positive"} className="shrink-0">
            {t("roles", { count: data.roleCount })}
          </V2Tag>
        </div>
        {data.facts.length > 0 || settingUp ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-v2-border pt-3.5 type-v2-body">
            {data.facts.map(({ field, value }) => (
              <div key={field} className="contents">
                <dt className="text-v2-muted-foreground">
                  {t(`facts.${field}`)}
                </dt>
                <dd className="wrap-anywhere">{value}</dd>
              </div>
            ))}
            {settingUp ? (
              <div className="contents">
                <dt className="text-v2-muted-foreground">{t("brain.label")}</dt>
                <dd className="wrap-anywhere">{t("brain.settingUp")}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {data.state === "ready" ? (
          <div className="flex flex-col gap-2 border-t border-v2-border pt-3.5">
            <h4 id={brainId} className="type-v2-small font-semibold">
              {t("brain.heading")}
            </h4>
            <ul aria-labelledby={brainId} className="flex flex-col gap-2">
              {data.brainItems.map((item, index) => (
                <BrainItemRow key={`${index}-${item.topic}`} item={item} />
              ))}
            </ul>
          </div>
        ) : null}
        <Link
          href={actions.linkTo({
            screen: "companies",
            company: data.companyId,
          })}
          aria-describedby={nameId}
          className={v2PillVariants({
            variant: "secondary",
            className: "self-start",
          })}
        >
          {t("open")}
        </Link>
      </V2ChatCard>
    </article>
  );
}
