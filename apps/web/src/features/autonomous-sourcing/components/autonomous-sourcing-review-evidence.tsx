import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CircleHelpIcon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { MarketTargetSection } from "@/features/market-signals/components/market-target-signals";
import type {
  AutonomousSourcingReviewCardView,
  AutonomousSourcingReviewMustHaveView,
  AutonomousSourcingReviewSeniorityView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-review-state";

const readingBadge = {
  cant_tell: "secondary",
  met: "success",
  not_met: "destructive",
} as const satisfies Record<
  AutonomousSourcingReviewMustHaveView["reading"],
  "secondary" | "success" | "destructive"
>;

const readingIcon = {
  cant_tell: CircleHelpIcon,
  met: CheckIcon,
  not_met: XIcon,
} as const satisfies Record<
  AutonomousSourcingReviewMustHaveView["reading"],
  typeof CheckIcon
>;

const verdictBadge = {
  maybe: "warning",
  no: "secondary",
  strong: "success",
} as const satisfies Record<
  AutonomousSourcingReviewCardView["verdict"],
  "secondary" | "success" | "warning"
>;

const seniorityBadge = {
  above: "warning",
  below: "warning",
  unknown: "secondary",
  within: "success",
} as const satisfies Record<
  AutonomousSourcingReviewSeniorityView["fit"],
  "secondary" | "success" | "warning"
>;

const seniorityIcon = {
  above: ArrowUpIcon,
  below: ArrowDownIcon,
  unknown: CircleHelpIcon,
  within: CheckIcon,
} as const satisfies Record<
  AutonomousSourcingReviewSeniorityView["fit"],
  typeof CheckIcon
>;

/**
 * What the judge said about the person: the verdict and its one-sentence reason,
 * a reading with its quoted evidence for every must-have, any warning sign it
 * found, and which company's search found them. Every reading and verdict is a
 * word as well as a colour and an icon. A person the judge turned away, drawn
 * into the reviewer sample, says so in words beside the verdict and in a visible
 * sentence, so the Member knows why a "no" is here. A card whose judgement recorded
 * where the person sits against the Role's seniority band says so too, as a word
 * with an arrow or a mark beside it and never as a colour alone: the level the
 * current title states, whether it is below, within or above the band, or that the
 * level is unknown. It shows the band's levels and never a number of years.
 */
export function AutonomousSourcingReviewEvidence({
  card,
}: Readonly<{ card: AutonomousSourcingReviewCardView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review");

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="flex min-w-0 flex-col gap-2">
        <h4 className="type-section-title">{t("judgeVerdict")}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <Badge size="lg" variant={verdictBadge[card.verdict]}>
            {t(`verdict.${card.verdict}`)}
          </Badge>
          {card.rejectSample ? (
            <Badge size="lg" variant="outline">
              {t("aiRejected")}
            </Badge>
          ) : null}
        </div>
        {card.rejectSample ? (
          <p className="type-body break-words text-muted-foreground">
            {t("aiRejectedHint")}
          </p>
        ) : null}
        <p className="type-reading break-words">{card.reason}</p>
      </section>

      {card.seniority === null ? null : (
        <AutonomousSourcingReviewSeniority seniority={card.seniority} />
      )}

      <section className="flex min-w-0 flex-col gap-2">
        <h4 className="type-section-title">{t("mustHavesTitle")}</h4>
        {card.mustHaves.length === 0 ? (
          <p className="type-body text-muted-foreground">{t("noMustHaves")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {card.mustHaves.map((mustHave) => {
              const Icon = readingIcon[mustHave.reading];
              return (
                <li
                  className="flex min-w-0 flex-col gap-1"
                  key={mustHave.stableKey}
                >
                  <p className="type-body font-medium break-words">
                    {mustHave.text}
                  </p>
                  <div>
                    <Badge variant={readingBadge[mustHave.reading]}>
                      <Icon aria-hidden="true" />
                      {t(`reading.${mustHave.reading}`)}
                    </Badge>
                  </div>
                  <p className="type-caption break-words text-muted-foreground">
                    {mustHave.evidence === null
                      ? t("noEvidence")
                      : t("evidence", { quote: mustHave.evidence })}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {card.antiPatterns.length === 0 ? null : (
        <section className="flex min-w-0 flex-col gap-2">
          <h4 className="type-section-title">{t("antiPatternsTitle")}</h4>
          <ul className="flex flex-col gap-3">
            {card.antiPatterns.map((hit) => (
              <li className="flex min-w-0 flex-col gap-1" key={hit.stableKey}>
                <p className="type-body font-medium break-words">{hit.text}</p>
                <p className="type-caption break-words text-muted-foreground">
                  {t("evidence", { quote: hit.evidence })}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="type-caption break-words text-muted-foreground">
        {t("foundBy", {
          company: card.foundBy.companyName,
          group: t(`groups.${card.foundBy.group}`),
        })}
      </p>

      <MarketTargetSection
        cell={card.market}
        companyName={card.foundBy.companyName}
      />
    </div>
  );
}

function AutonomousSourcingReviewSeniority({
  seniority,
}: Readonly<{ seniority: AutonomousSourcingReviewSeniorityView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review.seniority");
  const Icon = seniorityIcon[seniority.fit];
  const level = (value: AutonomousSourcingReviewSeniorityView["level"]) =>
    value === null ? "" : t(`levels.${value}`);
  const detail =
    seniority.level !== null
      ? t("titleLevel", { level: level(seniority.level) })
      : seniority.fit === "unknown"
        ? t("noLevel")
        : t("fromWorkHistory");
  const band =
    seniority.bandLevelMin === seniority.bandLevelMax
      ? t("bandSingle", { level: level(seniority.bandLevelMin) })
      : t("bandRange", {
          max: level(seniority.bandLevelMax),
          min: level(seniority.bandLevelMin),
        });

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h4 className="type-section-title">{t("title")}</h4>
      <div className="flex flex-wrap items-center gap-2">
        <Badge size="lg" variant={seniorityBadge[seniority.fit]}>
          <Icon aria-hidden="true" />
          {t(`fit.${seniority.fit}`)}
        </Badge>
      </div>
      <p className="type-body break-words">{detail}</p>
      <p className="type-caption break-words text-muted-foreground">{band}</p>
      {seniority.fit === "below" || seniority.fit === "above" ? (
        <p className="type-caption break-words text-muted-foreground">
          {t(`${seniority.fit}Hint`)}
        </p>
      ) : null}
    </section>
  );
}
