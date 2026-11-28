import { useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";
import { cn } from "@/lib/utils";

import {
  costPerApproved,
  describeRate,
  minimumSample,
  percentileDisc,
  type MetricsAvailability,
  type Rate,
} from "../metrics-figures";
import { useMetricsFormat, type MetricsFormat } from "../use-metrics-format";
import type { SampleMetricsSummary } from "../../sample-data/metrics";

type Card = Readonly<{
  id: string;
  read: "review" | "outcome";
  label: string;
  value: string;
  size: "figure" | "compact" | "text";
  detail: string;
}>;

const valueClassNames = {
  figure: "type-v2-figure",
  compact: "type-v2-figure-compact",
  text: "type-v2-section-title",
} as const;

function valueClassName(card: Card, available: boolean): string {
  return cn(valueClassNames[available ? card.size : "text"], "tabular-nums");
}

type Translate = ReturnType<typeof useTranslations<"V2.Metrics.keyRates">>;

function rateCard(
  id: string,
  read: Card["read"],
  label: string,
  rate: Rate,
  format: MetricsFormat,
  t: Translate,
  detail: string,
  tooFewNote: string,
): Card {
  if (rate.kind === "rate") {
    return {
      id,
      read,
      label,
      value: format.percent(rate.ratio),
      size: "figure",
      detail,
    };
  }

  return {
    id,
    read,
    label,
    value: t("ofCount", { count: rate.numerator, total: rate.denominator }),
    size: "compact",
    detail: tooFewNote,
  };
}

function reviewCards(
  summary: SampleMetricsSummary,
  format: MetricsFormat,
  t: Translate,
): { approval: Card; timeToDecide: Card } {
  const approval = describeRate(summary.approved, summary.decided);
  const median = percentileDisc(summary.dwellSeconds, 0.5);
  const slowest = percentileDisc(summary.dwellSeconds, 0.9);

  return {
    approval: rateCard(
      "approval",
      "review",
      t("approval.label"),
      approval,
      format,
      t,
      t("approval.detail", {
        approved: summary.approved,
        decided: summary.decided,
      }),
      t("approval.tooFew", {
        needed: approval.kind === "tooFew" ? approval.needed : 0,
      }),
    ),
    timeToDecide:
      median === null || slowest === null
        ? {
            id: "timeToDecide",
            read: "review",
            label: t("timeToDecide.label"),
            value: t("none"),
            size: "compact",
            detail: t("timeToDecide.tooFew", {
              count: summary.dwellSeconds.length,
              needed: minimumSample,
            }),
          }
        : {
            id: "timeToDecide",
            read: "review",
            label: t("timeToDecide.label"),
            value: format.duration(median),
            size: "figure",
            detail: t("timeToDecide.detail", {
              time: format.duration(slowest),
            }),
          },
  };
}

function outcomeCards(
  summary: SampleMetricsSummary,
  format: MetricsFormat,
  t: Translate,
): readonly Card[] {
  const reply = describeRate(summary.replied, summary.contacted);
  const interested = describeRate(summary.interested, summary.replied);
  const client = describeRate(summary.clientApproved, summary.sentToClient);
  const handled = summary.aiAnswered + summary.aiHeld;
  const ai = describeRate(summary.aiAnswered, handled);
  const cost = costPerApproved(summary);
  const needed = (rate: Rate) => (rate.kind === "tooFew" ? rate.needed : 0);

  return [
    rateCard(
      "reply",
      "outcome",
      t("reply.label"),
      reply,
      format,
      t,
      t("reply.detail", {
        replied: summary.replied,
        contacted: summary.contacted,
      }),
      t("reply.tooFew", { needed: needed(reply) }),
    ),
    rateCard(
      "interested",
      "outcome",
      t("interested.label"),
      interested,
      format,
      t,
      t("interested.detail", {
        interested: summary.interested,
        replied: summary.replied,
      }),
      t("interested.tooFew", { needed: needed(interested) }),
    ),
    summary.sentToClient === 0
      ? {
          id: "clientApproval",
          read: "outcome",
          label: t("clientApproval.label"),
          value: t("none"),
          size: "compact",
          detail: t("clientApproval.noneYet"),
        }
      : rateCard(
          "clientApproval",
          "outcome",
          t("clientApproval.label"),
          client,
          format,
          t,
          t("clientApproval.detail", {
            approved: summary.clientApproved,
            sent: summary.sentToClient,
          }),
          t("clientApproval.tooFew", { needed: needed(client) }),
        ),
    cost === null
      ? {
          id: "cost",
          read: "outcome",
          label: t("cost.label"),
          value: t("none"),
          size: "compact",
          detail: t("cost.noneYet"),
        }
      : {
          id: "cost",
          read: "outcome",
          label: t("cost.label"),
          value: format.money(cost.cents),
          size: "figure",
          detail: t(cost.fewApprovals ? "cost.detailFew" : "cost.detail", {
            spend: format.money(summary.spendCents),
            needed: minimumSample,
          }),
        },
    handled === 0
      ? {
          id: "aiAnswered",
          read: "outcome",
          label: t("aiAnswered.label"),
          value: t("none"),
          size: "compact",
          detail: t("aiAnswered.noneYet"),
        }
      : rateCard(
          "aiAnswered",
          "outcome",
          t("aiAnswered.label"),
          ai,
          format,
          t,
          t("aiAnswered.detail", {
            answered: summary.aiAnswered,
            held: summary.aiHeld,
          }),
          t("aiAnswered.tooFew", { needed: needed(ai) }),
        ),
  ];
}

/** The seven key rates. A rate under its minimum shows the counts, never a percentage. */
export function MetricsKeyRates({
  availability,
  summary,
}: Readonly<{
  availability: MetricsAvailability;
  summary: SampleMetricsSummary;
}>) {
  const t = useTranslations("V2.Metrics.keyRates");
  const unavailable = useTranslations("V2.Metrics.unavailable");
  const format = useMetricsFormat();

  const review = reviewCards(summary, format, t);
  const [reply, interested, clientApproval, cost, aiAnswered] = outcomeCards(
    summary,
    format,
    t,
  );
  const cards: readonly (Card | undefined)[] = [
    review.approval,
    reply,
    interested,
    clientApproval,
    cost,
    review.timeToDecide,
    aiAnswered,
  ];

  return (
    <section
      aria-label={t("label")}
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {cards.flatMap((card) => {
        if (card === undefined) return [];
        const available =
          card.read === "outcome" ? availability.outcome : availability.review;

        return [
          <V2Card key={card.id} className="flex min-w-0 flex-col gap-1.5 p-5">
            <span className="font-medium text-v2-muted-foreground">
              {card.label}
            </span>
            <span className={valueClassName(card, available)}>
              {available ? card.value : unavailable("value")}
            </span>
            <span className="type-v2-small text-v2-muted-foreground">
              {available ? card.detail : unavailable("section")}
            </span>
          </V2Card>,
        ];
      })}
    </section>
  );
}
