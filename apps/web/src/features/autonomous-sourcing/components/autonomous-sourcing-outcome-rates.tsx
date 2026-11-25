import { CircleAlertIcon, UsersIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  AutonomousSourcingOutcomeOriginView,
  AutonomousSourcingOutcomeRateView,
  AutonomousSourcingOutcomeState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import { autonomousSourcingOutcomeMetricsMinSample } from "@provena/domain";

import {
  AutonomousSourcingMetricsHeading as Heading,
  type AutonomousSourcingMetricsHeadingLevel as Level,
} from "./autonomous-sourcing-metrics-parts";

/** A count with the share it is of its basis: a percentage from the minimum sample, the counts alone below. */
function CountWithRate({
  basis,
  count,
  rate,
}: Readonly<{
  basis: "contacted" | "replied" | "interested";
  count: number;
  rate: AutonomousSourcingOutcomeRateView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.outcomes");

  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium tabular-nums">{t("count", { count })}</span>
      <span className="type-caption text-muted-foreground tabular-nums">
        {rate.kind === "rate"
          ? t("rate", {
              denominator: rate.denominator,
              numerator: rate.numerator,
              percent: rate.fraction,
            })
          : t("tooFew", {
              denominator: rate.denominator,
              needed: rate.needed,
              numerator: rate.numerator,
            })}
      </span>
      <span className="type-caption text-muted-foreground">
        {t(`basis.${basis}`)}
      </span>
    </div>
  );
}

function OriginName({
  origin,
}: Readonly<{ origin: AutonomousSourcingOutcomeOriginView["origin"] }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.outcomes");
  const candidates = useTranslations("Product.Role.candidates");

  return origin === "autonomous_sourcing"
    ? candidates("origin.autonomousSourcing")
    : t("origins.sourcing");
}

/**
 * What became of the candidates approved in the window, for each origin: contacted, replied and
 * interested with the rate each is of the step before it, only from the minimum sample, and who set
 * the label of the replies. It fails on its own: an unavailable read says so here and leaves the
 * sections beside it.
 */
export function AutonomousSourcingOutcomeRates({
  level,
  state,
  windowLabel,
}: Readonly<{
  level: Level;
  state: AutonomousSourcingOutcomeState;
  windowLabel: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.outcomes");
  const inner = (level + 1) as Level;

  return (
    <section
      aria-labelledby="metrics-outcomes-heading"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <Heading id="metrics-outcomes-heading" level={level}>
          {t("heading")}
        </Heading>
        <p className="type-body text-muted-foreground">{t("note")}</p>
      </div>
      {state.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      ) : state.view.origins.every((origin) => origin.counts.approved === 0) ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("empty.description", { window: windowLabel })}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="rounded-lg border bg-card">
            <Table scrollRegionLabel={t("table.label")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("table.origin")}</TableHead>
                  <TableHead>{t("columns.approved")}</TableHead>
                  <TableHead>{t("columns.contacted")}</TableHead>
                  <TableHead>{t("columns.replied")}</TableHead>
                  <TableHead>{t("columns.interested")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.view.origins.map((origin) => (
                  <TableRow key={origin.origin}>
                    <TableCell className="align-top font-medium whitespace-normal">
                      <OriginName origin={origin.origin} />
                    </TableCell>
                    <TableCell className="align-top tabular-nums">
                      {t("count", { count: origin.counts.approved })}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CountWithRate
                        basis="contacted"
                        count={origin.counts.contacted}
                        rate={origin.contacted}
                      />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CountWithRate
                        basis="replied"
                        count={origin.counts.replied}
                        rate={origin.replied}
                      />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CountWithRate
                        basis="interested"
                        count={origin.counts.interested}
                        rate={origin.interested}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <section
            aria-labelledby="metrics-outcomes-labels-heading"
            className="flex flex-col gap-1"
          >
            <Heading id="metrics-outcomes-labels-heading" level={inner}>
              {t("labels.heading")}
            </Heading>
            <ul className="flex flex-col gap-2 type-body text-muted-foreground tabular-nums">
              {state.view.origins.map((origin) => (
                <li className="flex flex-col gap-0.5" key={origin.origin}>
                  <span className="font-medium text-foreground">
                    <OriginName origin={origin.origin} />
                  </span>
                  <span>
                    {t("labels.repliedBy", {
                      ai: origin.counts.labelledByAi,
                      member: origin.counts.labelledByMember,
                      unlabelled: origin.counts.unlabelled,
                    })}
                  </span>
                  <span>
                    {t("labels.interestedBy", {
                      ai: origin.counts.interestedByAi,
                      member: origin.counts.interestedByMember,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section
            aria-labelledby="metrics-outcomes-cautions-heading"
            className="flex flex-col gap-1"
          >
            <Heading id="metrics-outcomes-cautions-heading" level={inner}>
              {t("cautions.heading")}
            </Heading>
            <ul className="flex list-disc flex-col gap-1 pl-5 type-body text-muted-foreground">
              <li>{t("cautions.labels")}</li>
              <li>{t("cautions.newer")}</li>
              <li>{t("cautions.email")}</li>
              <li>
                {t("cautions.smallSample", {
                  minimum: autonomousSourcingOutcomeMetricsMinSample,
                })}
              </li>
            </ul>
          </section>
        </>
      )}
    </section>
  );
}
