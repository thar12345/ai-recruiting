import { CircleAlertIcon, GaugeIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { DocumentTitle } from "@/components/document-title";
import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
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
import type { AutonomousSourcingMetricsChoice } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-query";
import type {
  AutonomousSourcingDecisionTimeView,
  AutonomousSourcingDurationView,
  AutonomousSourcingMetricsGroupView,
  AutonomousSourcingMetricsState,
  AutonomousSourcingMetricsView,
  AutonomousSourcingRateView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import { autonomousSourcingReviewMetricsMinDecisions } from "@provena/domain";

import { AutonomousSourcingApprovalRate } from "./autonomous-sourcing-approval-rate";
import { AutonomousSourcingCostPerApproved } from "./autonomous-sourcing-cost-per-approved";
import { AutonomousSourcingMetricsControls } from "./autonomous-sourcing-metrics-controls";
import { AutonomousSourcingOutcomeRates } from "./autonomous-sourcing-outcome-rates";
import {
  AutonomousSourcingMetricsHeading,
  AutonomousSourcingMetricsStat,
  type AutonomousSourcingMetricsHeadingLevel,
} from "./autonomous-sourcing-metrics-parts";

type ReadyState = Extract<AutonomousSourcingMetricsState, { status: "ready" }>;
type Level = AutonomousSourcingMetricsHeadingLevel;
const Heading = AutonomousSourcingMetricsHeading;
const Stat = AutonomousSourcingMetricsStat;

function Duration({
  duration,
}: Readonly<{ duration: AutonomousSourcingDurationView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.time");

  if (duration.minutes === 0) {
    return <>{t("seconds", { seconds: duration.seconds })}</>;
  }
  return duration.seconds === 0 ? (
    <>{t("minutes", { minutes: duration.minutes })}</>
  ) : (
    <>
      {t("minutesSeconds", {
        minutes: duration.minutes,
        seconds: duration.seconds,
      })}
    </>
  );
}

/** What the decision time says besides its figure: how many times were measured, and what is left out. */
function TimeNotes({
  time,
}: Readonly<{ time: AutonomousSourcingDecisionTimeView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.time");

  return (
    <>
      <span className="type-caption text-muted-foreground tabular-nums">
        {t("measured", { count: time.count })}
      </span>
      {time.missingCount === 0 ? null : (
        <span className="type-caption text-muted-foreground tabular-nums">
          {t("missing", { count: time.missingCount })}
        </span>
      )}
      {time.kind === "time" && time.clampedCount > 0 ? (
        <span className="type-caption text-muted-foreground tabular-nums">
          {t("clamped", { count: time.clampedCount })}
        </span>
      ) : null}
    </>
  );
}

function StatRow({
  group,
}: Readonly<{ group: AutonomousSourcingMetricsGroupView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.stats");
  const time = group.decisionTime;

  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat caption={t("queueNote")} label={t("queue")}>
        <AutonomousSourcingApprovalRate rate={group.queue} variant="stat" />
      </Stat>
      <Stat caption={t("sampleNote")} label={t("sample")}>
        <AutonomousSourcingApprovalRate
          rate={group.rejectSample}
          variant="stat"
        />
      </Stat>
      <Stat label={t("median")}>
        {time.kind === "time" ? (
          <span className="type-card-title font-semibold tabular-nums">
            <Duration duration={time.median} />
          </span>
        ) : (
          <>
            <span className="type-card-title font-semibold">
              {t("timeTooFew")}
            </span>
            <span className="type-body tabular-nums">
              {t("timeTooFewDetail", {
                count: time.count,
                needed: time.needed,
              })}
            </span>
          </>
        )}
        <TimeNotes time={time} />
      </Stat>
      <Stat caption={t("slowestNote")} label={t("slowest")}>
        {time.kind === "time" ? (
          <span className="type-card-title font-semibold tabular-nums">
            <Duration duration={time.slowest} />
          </span>
        ) : (
          <span className="type-card-title font-semibold">
            {t("timeTooFew")}
          </span>
        )}
      </Stat>
    </dl>
  );
}

/** A table of one kind of row, each with a name and its approval rate. */
function RateTable({
  caption,
  firstColumn,
  heading,
  level,
  note,
  rows,
  tableLabel,
}: Readonly<{
  caption?: string | undefined;
  firstColumn: string;
  heading: string;
  level: Level;
  note?: string | undefined;
  rows: readonly Readonly<{
    key: string;
    name: ReactNode;
    rate: AutonomousSourcingRateView;
  }>[];
  tableLabel: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.tables");

  return (
    <div className="flex flex-col gap-2">
      <Heading level={level}>{heading}</Heading>
      {note === undefined ? null : (
        <p className="type-body text-muted-foreground">{note}</p>
      )}
      <div className="rounded-lg border bg-card">
        <Table scrollRegionLabel={tableLabel}>
          <TableHeader>
            <TableRow>
              <TableHead>{firstColumn}</TableHead>
              <TableHead>{t("approval")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell className="align-top font-medium whitespace-normal">
                  {row.name}
                </TableCell>
                <TableCell className="align-top whitespace-normal">
                  <AutonomousSourcingApprovalRate rate={row.rate} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {caption === undefined ? null : (
        <p className="type-body text-muted-foreground">{caption}</p>
      )}
    </div>
  );
}

function GroupSection({
  group,
  index,
  level,
}: Readonly<{
  group: AutonomousSourcingMetricsGroupView;
  index: number;
  level: Level;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.tables");
  const groups = useTranslations("Product.AutonomousSourcing.metrics.groups");
  const cycleCopy = useTranslations(
    "Product.AutonomousSourcing.role.activity.cycles",
  );
  const companyCopy = useTranslations(
    "Product.AutonomousSourcing.role.companies.groups",
  );
  const verdictCopy = useTranslations(
    "Product.AutonomousSourcing.role.review.verdict",
  );
  const signalCopy = useTranslations("Product.MarketSignals.kinds");
  const signalCoverage = useTranslations("Product.MarketSignals.coverage");
  const buckets = useTranslations("Product.AutonomousSourcing.metrics.signals");
  const name =
    group.label.kind === "all"
      ? groups("all")
      : group.label.kind === "judge_prompt"
        ? groups("judgePrompt", { number: group.label.versionNumber })
        : groups("policy", { number: group.label.versionNumber });
  const inner = (level + 1) as Level;
  const idBase = `metrics-group-${index}`;

  return (
    <section
      aria-labelledby={`${idBase}-heading`}
      className="flex flex-col gap-4"
    >
      <Heading id={`${idBase}-heading`} level={level}>
        {name}
      </Heading>
      <StatRow group={group} />
      <RateTable
        caption={
          group.byCycleTruncated
            ? t("cycles.truncated", { count: group.byCycle.length })
            : undefined
        }
        firstColumn={t("cycles.column")}
        heading={t("cycles.heading")}
        level={inner}
        rows={group.byCycle.map((cycle) => ({
          key: cycle.key,
          name:
            cycle.roleCount === null ? (
              <span className="flex flex-wrap items-center gap-2">
                <span>{cycleCopy("cycle", { number: cycle.cycleNumber })}</span>
                {cycle.status === null ? null : (
                  <Badge variant="outline">
                    {cycleCopy(`statuses.${cycle.status}`)}
                  </Badge>
                )}
              </span>
            ) : (
              <span className="flex flex-col gap-0.5">
                <span>{cycleCopy("cycle", { number: cycle.cycleNumber })}</span>
                <span className="type-caption font-normal text-muted-foreground">
                  {t("cycles.roles", { count: cycle.roleCount })}
                </span>
              </span>
            ),
          rate: cycle.rate,
        }))}
        tableLabel={t("cycles.label", { group: name })}
      />
      <RateTable
        firstColumn={t("verdict.column")}
        heading={t("verdict.heading")}
        level={inner}
        rows={group.byVerdict.map((row) => ({
          key: row.verdict,
          name: verdictCopy(row.verdict),
          rate: row.rate,
        }))}
        tableLabel={t("verdict.label", { group: name })}
      />
      <RateTable
        firstColumn={t("company.column")}
        heading={t("company.heading")}
        level={inner}
        note={t("company.note")}
        rows={group.byGroup.map((row) => ({
          key: row.group,
          name: companyCopy(row.group),
          rate: row.rate,
        }))}
        tableLabel={t("company.label", { group: name })}
      />
      <RateTable
        firstColumn={t("signal.column")}
        heading={t("signal.heading")}
        level={inner}
        note={t("signal.note")}
        rows={group.bySignal.map((row) => ({
          key: row.bucket,
          name:
            row.bucket === "none" || row.bucket === "untracked" ? (
              buckets(row.bucket)
            ) : row.bucket === "tender_offer" ? (
              <span className="flex flex-col gap-0.5">
                <span>{signalCopy(row.bucket)}</span>
                <span className="type-caption font-normal text-muted-foreground">
                  {signalCoverage(row.bucket)}
                </span>
              </span>
            ) : (
              signalCopy(row.bucket)
            ),
          rate: row.rate,
        }))}
        tableLabel={t("signal.label", { group: name })}
      />
    </section>
  );
}

/** Every Role with a cycle in the window, with its queue and its sample. Titles are read apart from the figures. */
function RolesSection({
  level,
  state,
}: Readonly<{ level: Level; state: ReadyState }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.roles");
  const { view } = state;

  if (view.perRole === null) return null;
  return (
    <section
      aria-labelledby="metrics-roles-heading"
      className="flex flex-col gap-2"
    >
      <Heading id="metrics-roles-heading" level={level}>
        {t("heading")}
      </Heading>
      <p className="type-body text-muted-foreground">{t("note")}</p>
      {state.roleTitles === "unavailable" ? (
        <Alert variant="warning">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("titlesUnavailable.title")}</AlertTitle>
          <AlertDescription>
            {t("titlesUnavailable.description")}
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table scrollRegionLabel={t("label")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("role")}</TableHead>
                <TableHead>{t("queue")}</TableHead>
                <TableHead>{t("sample")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.perRole.map((row) => (
                <TableRow key={row.roleId}>
                  <TableCell className="align-top font-medium whitespace-normal">
                    {row.roleTitle === null ? (
                      t("notListed")
                    ) : (
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={
                          `/beta/autonomous-sourcing/${row.roleId}/metrics` as Route
                        }
                      >
                        {row.roleTitle}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <AutonomousSourcingApprovalRate rate={row.queue} />
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <AutonomousSourcingApprovalRate rate={row.rejectSample} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {view.perRoleTruncated ? (
        <p className="type-body text-muted-foreground">
          {t("truncated", { count: view.perRole.length })}
        </p>
      ) : null}
    </section>
  );
}

/** What the reader needs to know before trusting a figure. */
function Cautions({
  level,
  view,
}: Readonly<{ level: Level; view: AutonomousSourcingMetricsView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cautions");

  return (
    <section
      aria-labelledby="metrics-cautions-heading"
      className="flex flex-col gap-1"
    >
      <Heading id="metrics-cautions-heading" level={level}>
        {t("heading")}
      </Heading>
      <ul className="flex list-disc flex-col gap-1 pl-5 type-body text-muted-foreground">
        <li>
          {t("smallSample", {
            minimum: autonomousSourcingReviewMetricsMinDecisions,
          })}
        </li>
        <li>{t("dwell")}</li>
        <li>{t("sample")}</li>
        {view.roleId === null ? <li>{t("crossRole")}</li> : null}
        {view.split === "policy" ? <li>{t("policy")}</li> : null}
      </ul>
    </section>
  );
}

/** The sections that come after the review figures: what an approved candidate cost, and what came of it. */
function OutcomeSections({
  level,
  state,
  window,
}: Readonly<{
  level: Level;
  state: Exclude<AutonomousSourcingMetricsState, { status: "not_found" }>;
  window: AutonomousSourcingMetricsChoice["window"];
}>) {
  const controlCopy = useTranslations(
    "Product.AutonomousSourcing.metrics.controls",
  );
  const windowLabel = controlCopy(`windows.${window}`);

  return (
    <>
      <AutonomousSourcingCostPerApproved
        level={level}
        state={state.outcome}
        windowLabel={windowLabel}
      />
      <AutonomousSourcingOutcomeRates
        level={level}
        state={state.outcome}
        windowLabel={windowLabel}
      />
    </>
  );
}

function MetricsBody({
  choice,
  level,
  path,
  state,
}: Readonly<{
  choice: AutonomousSourcingMetricsChoice;
  level: Level;
  path: string;
  state: Exclude<AutonomousSourcingMetricsState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics");
  const controlCopy = useTranslations(
    "Product.AutonomousSourcing.metrics.controls",
  );

  // The window and the time are the page's, not one section's: they are drawn whichever section is shown.
  const asOf =
    state.status === "ready"
      ? state.view.asOf
      : state.outcome.status === "ready"
        ? state.outcome.view.asOf
        : null;
  const controls = (
    <div className="flex flex-col gap-2">
      <AutonomousSourcingMetricsControls choice={choice} path={path} />
      {asOf === null ? null : (
        <p className="type-caption text-muted-foreground">
          {t("asOf", { asOf: new Date(asOf) })}
        </p>
      )}
    </div>
  );

  if (state.status === "unavailable") {
    return (
      <>
        {controls}
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
        <OutcomeSections level={level} state={state} window={choice.window} />
      </>
    );
  }
  const { view } = state;
  const windowLabel = controlCopy(`windows.${view.window}`);

  return (
    <>
      {controls}
      {view.cyclesIncluded === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GaugeIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>
              {view.roleId === null
                ? t("empty.descriptionAcross", { window: windowLabel })
                : t("empty.descriptionRole", { window: windowLabel })}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {view.groups.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <GaugeIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{t("noGroups.title")}</EmptyTitle>
                <EmptyDescription>{t("noGroups.description")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            view.groups.map((group, index) => (
              <GroupSection
                group={group}
                index={index}
                key={group.key}
                level={level}
              />
            ))
          )}
          <RolesSection level={level} state={state} />
          <Cautions level={level} view={view} />
        </>
      )}
      <OutcomeSections level={level} state={state} window={view.window} />
    </>
  );
}

/** A Role's Metrics tab: its review quality, inside the Role's own page. */
export function AutonomousSourcingMetricsScreen({
  choice,
  path,
  state,
}: Readonly<{
  choice: AutonomousSourcingMetricsChoice;
  /** The path of this page without a query, which the controls link back to. */
  path: string;
  state: Exclude<AutonomousSourcingMetricsState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading type-section-title font-semibold">
          {t("roleTitle")}
        </h2>
        <p className="type-body text-muted-foreground">
          {t("roleDescription")}
        </p>
      </div>
      <MetricsBody choice={choice} level={3} path={path} state={state} />
    </div>
  );
}

/** The page across Roles. It is not inside a Role, so it has its own header. */
export function AutonomousSourcingMetricsAcrossScreen({
  choice,
  path,
  state,
}: Readonly<{
  choice: AutonomousSourcingMetricsChoice;
  path: string;
  state: Exclude<AutonomousSourcingMetricsState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics");

  return (
    <div className="flex min-h-svh flex-col">
      <DocumentTitle>{t("title")}</DocumentTitle>
      <PageHeader
        action={
          <Link
            className={buttonVariants({ size: "default", variant: "outline" })}
            href={"/beta/autonomous-sourcing" as Route}
          >
            {t("back")}
          </Link>
        }
        description={t("description")}
        title={t("title")}
      />
      <div className="flex flex-col gap-6 p-4 sm:p-6">
        <MetricsBody choice={choice} level={2} path={path} state={state} />
      </div>
    </div>
  );
}
