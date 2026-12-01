import { CircleAlertIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import {
  marketSignalFunctionKeys,
  type MarketSignalFunctionKey,
} from "@provena/domain";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

import { useMarketOpennessSentence } from "../market-openness-sentence";
import type {
  MarketTeamOpennessReasonView,
  MarketTeamOpennessState,
} from "../market-signals-state";
import { marketTeamOpennessHref } from "../market-team-openness-query";
import { strengthIcon } from "./market-signal-item";
import { MarketSignalSourceLink } from "./market-signal-source-link";
import { useMarketDay } from "./use-market-day";

/** One team: a link to the same page, marked current when it is the team chosen. */
function TeamLink({
  current,
  href,
  label,
}: Readonly<{ current: boolean; href: string; label: string }>) {
  return (
    <Link
      aria-current={current ? "true" : undefined}
      className={buttonVariants({ variant: current ? "secondary" : "outline" })}
      href={href as Route}
    >
      {label}
    </Link>
  );
}

/**
 * One live signal that counts for a role on the team: its sentence, or the kind of the signal when
 * the stored figures give none, its strength and what it adds in words, the day it happened or
 * began, until when it counts, whether it is about the whole company or this team, and for news
 * the page it came from. No meaning rests on colour.
 */
function MarketTeamOpennessReason({
  reason,
}: Readonly<{ reason: MarketTeamOpennessReasonView }>) {
  const t = useTranslations("Product.MarketSignals");
  const day = useMarketDay();
  const sentenceOf = useMarketOpennessSentence();
  const Icon = strengthIcon[reason.strength];
  const sentence =
    reason.sentence === null ? null : sentenceOf(reason.sentence);

  return (
    <li className="flex min-w-0 flex-col gap-1">
      <span className="type-body font-medium break-words">
        {sentence ?? t(`kinds.${reason.kind}`)}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          {reason.scope === "team"
            ? t("teamOpenness.scopeTeam")
            : t("teamOpenness.scopeCompany")}
        </Badge>
        <Badge variant="outline">
          <Icon aria-hidden="true" />
          {t(`strengths.${reason.strength}`)}
        </Badge>
        <span className="type-caption text-muted-foreground">
          {t("teamOpenness.weight", { weight: reason.weight })}
        </span>
      </div>
      <p className="type-caption break-words text-muted-foreground">
        {reason.source === null
          ? t("item.since", { date: day(reason.occurredOn) })
          : t("item.happened", { date: day(reason.occurredOn) })}
      </p>
      <p className="type-caption break-words text-muted-foreground">
        {reason.fadesOn === null
          ? t("teamOpenness.whileTrue")
          : t("teamOpenness.fadesOn", { date: day(reason.fadesOn) })}
      </p>
      {reason.source === null ? null : (
        <p className="type-caption break-words text-muted-foreground">
          <span>{t("item.source")}</span>{" "}
          <MarketSignalSourceLink
            publisher={reason.source.publisher}
            url={reason.source.url}
          />
        </p>
      )}
    </li>
  );
}

/**
 * How open this company is for a role on one team: a link for each team a signal can name, and
 * for the one chosen the company's score for that role with the live signals that make it up, the
 * company-wide ones and that team's own. The choice is in the address, so each team is a link and
 * the section works with no script. A score is drawn only while it counts, always with its reasons;
 * a stale or unscored company says so and has no number, and a dormant company says it is dormant, and a failed read is an alert that leaves
 * the rest of the page whole.
 */
export function MarketCompanyTeamOpenness({
  dormant = false,
  openness,
  path,
  team,
}: Readonly<{
  /** True for a dormant company, which the tracker scores zero and which holds no live signal. */
  dormant?: boolean;
  openness: MarketTeamOpennessState;
  /** The path of the company page, without a query. */
  path: string;
  team: MarketSignalFunctionKey | null;
}>) {
  const t = useTranslations("Product.MarketSignals");
  const day = useMarketDay();

  return (
    <section
      aria-labelledby="market-company-team-openness"
      className="flex flex-col gap-3"
    >
      <h2 className="type-section-title" id="market-company-team-openness">
        {t("teamOpenness.title")}
      </h2>
      <p className="type-body text-muted-foreground">
        {t("teamOpenness.description")}
      </p>
      <div
        aria-labelledby="market-company-team-label"
        className="flex flex-col gap-1"
        role="group"
      >
        <span
          className="type-label text-muted-foreground"
          id="market-company-team-label"
        >
          {t("teamOpenness.teamLabel")}
        </span>
        <div className="flex flex-wrap gap-1">
          {marketSignalFunctionKeys.map((key) => (
            <TeamLink
              current={key === team}
              href={marketTeamOpennessHref(path, key)}
              key={key}
              label={t(`functions.${key}`)}
            />
          ))}
        </div>
      </div>
      {openness.status === "not_chosen" || team === null ? (
        <p className="type-body text-muted-foreground">
          {t("teamOpenness.choose")}
        </p>
      ) : openness.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{t("teamOpenness.unavailable")}</AlertDescription>
        </Alert>
      ) : openness.view.state === "stale" ? (
        <p className="type-body break-words text-muted-foreground">
          {t("teamOpenness.stale", { date: day(openness.view.scoredOn) })}
        </p>
      ) : openness.view.state === "unscored" ? (
        <p className="type-body break-words text-muted-foreground">
          {dormant ? t("teamOpenness.dormant") : t("teamOpenness.unscored")}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <p className="type-body break-words">
            <span className="font-medium">
              {t("teamOpenness.score", {
                score: openness.view.score,
                team: t(`functions.${team}`),
              })}
            </span>{" "}
            <span className="text-muted-foreground">
              {t("teamOpenness.companyScore", {
                score: openness.view.companyScore,
              })}
            </span>
          </p>
          {openness.view.reasons.length === 0 ? (
            <p className="type-body break-words text-muted-foreground">
              {t("teamOpenness.noReasons")}
            </p>
          ) : (
            <ul
              aria-label={t("teamOpenness.reasonsLabel")}
              className="flex flex-col gap-3"
            >
              {openness.view.reasons.map((reason) => (
                <MarketTeamOpennessReason
                  key={reason.signalId}
                  reason={reason}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
