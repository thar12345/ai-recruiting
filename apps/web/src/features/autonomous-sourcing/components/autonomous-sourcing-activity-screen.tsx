import { CircleAlertIcon, PauseIcon, ReceiptTextIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
  AutonomousSourcingActivityCycleView,
  AutonomousSourcingActivityState,
  AutonomousSourcingActivityView,
  AutonomousSourcingOutsideCycleRowView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-activity-state";

import { AutonomousSourcingCapForm } from "./autonomous-sourcing-cap-form";
import { AutonomousSourcingSpendAmount } from "./autonomous-sourcing-spend-amount";

/**
 * Where this month's spend came from and how it stands against the cap: what was
 * spent, what is held for calls in progress, what is left, and the four sources that add
 * up to the spend. Every cost is what the cap counted, with unknown costs said, never
 * drawn as zero.
 */
function MonthSection({
  view,
}: Readonly<{ view: AutonomousSourcingActivityView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.month");
  const format = useFormatter();
  const { cap, month } = view;
  const resetDate = format.dateTime(new Date(month.resetsAt), {
    dateStyle: "long",
    timeZone: "UTC",
  });

  return (
    <section
      aria-labelledby="activity-month-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h3
          className="font-heading type-card-title font-semibold"
          id="activity-month-heading"
        >
          {t("heading")}
        </h3>
        <p className="type-body text-muted-foreground">
          {t("period", {
            end: new Date(month.resetsAt),
            start: new Date(month.startsAt),
          })}
        </p>
      </div>
      {cap.pauseReason === "monthly_cap_reached" ? (
        <Alert role="note" variant="warning">
          <PauseIcon aria-hidden="true" />
          <AlertDescription>
            {t("pausedByCap", { date: resetDate })}
          </AlertDescription>
        </Alert>
      ) : month.capReached && cap.enabled ? (
        <Alert role="note" variant="warning">
          <PauseIcon aria-hidden="true" />
          <AlertDescription>{t("capReached")}</AlertDescription>
        </Alert>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
          <dt className="type-label text-muted-foreground">{t("spent")}</dt>
          <dd className="type-card-title font-semibold">
            <AutonomousSourcingSpendAmount cost={month.total} />
          </dd>
          <dd className="type-caption text-muted-foreground">
            {t("spentNote")}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
          <dt className="type-label text-muted-foreground">{t("held")}</dt>
          <dd className="type-card-title font-semibold tabular-nums">
            <AutonomousSourcingSpendAmount
              cost={
                month.inFlightUsd === 0
                  ? { kind: "none" }
                  : { amountUsd: month.inFlightUsd, kind: "exact" }
              }
            />
          </dd>
          <dd className="type-caption text-muted-foreground">
            {t("heldNote")}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
          <dt className="type-label text-muted-foreground">{t("remaining")}</dt>
          <dd className="type-card-title font-semibold tabular-nums">
            <AutonomousSourcingSpendAmount
              cost={
                month.remainingUsd === 0
                  ? { kind: "none" }
                  : { amountUsd: month.remainingUsd, kind: "exact" }
              }
            />
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
          <dt className="type-label text-muted-foreground">{t("cap")}</dt>
          <dd className="type-card-title font-semibold tabular-nums">
            <AutonomousSourcingSpendAmount
              cost={{ amountUsd: cap.effectiveCapUsd, kind: "exact" }}
            />
          </dd>
          <dd className="type-caption text-muted-foreground">
            {cap.monthlyCapUsd === null ? t("capDefault") : t("capOwn")}
          </dd>
        </div>
      </dl>
      <div className="rounded-lg border bg-card">
        <Table scrollRegionLabel={t("breakdownLabel")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("source")}</TableHead>
              <TableHead className="text-right">{t("items")}</TableHead>
              <TableHead>{t("sourceTotal")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {month.parts.map((part) => (
              <TableRow key={part.source}>
                <TableCell className="font-medium whitespace-normal">
                  {t(`sources.${part.source}`)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {part.count}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <AutonomousSourcingSpendAmount cost={part.total} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

function CycleIdentity({
  cycle,
}: Readonly<{ cycle: AutonomousSourcingActivityCycleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");
  const cycleCopy = useTranslations("Product.AutonomousSourcing.role.cycle");

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {t("cycle", { number: cycle.cycleNumber })}
        </span>
        <Badge variant="outline">{t(`statuses.${cycle.status}`)}</Badge>
      </div>
      <span className="type-caption text-muted-foreground">
        {t("origin", {
          date: new Date(cycle.createdAt),
          trigger: t(`triggers.${cycle.trigger}`),
        })}
      </span>
      {cycle.stopReason === null ? null : (
        <span className="type-caption text-muted-foreground">
          {cycleCopy(`stopped.${cycle.stopReason}`)}
        </span>
      )}
    </div>
  );
}

function CycleFound({
  cycle,
}: Readonly<{ cycle: AutonomousSourcingActivityCycleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");

  return (
    <div className="flex flex-col gap-1">
      <span>
        {t("found", {
          companies: cycle.counts.companiesPlanned,
          profiles: cycle.counts.profilesFound,
          searches: cycle.counts.searched,
        })}
      </span>
      <span className="text-muted-foreground">
        {t("judged", { count: cycle.counts.judged })}
      </span>
    </div>
  );
}

function CycleReview({
  cycle,
}: Readonly<{ cycle: AutonomousSourcingActivityCycleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");

  return (
    <div className="flex flex-col gap-1">
      <span>
        {t("shown", {
          queued: cycle.counts.queued,
          samples: cycle.counts.rejectSamples,
          shown: cycle.counts.shown,
        })}
      </span>
      <span className="text-muted-foreground">
        {t("decisions", {
          approved: cycle.counts.approved,
          rejected: cycle.counts.rejected,
          waiting: cycle.counts.waiting,
        })}
      </span>
    </div>
  );
}

function CycleSpend({
  cycle,
}: Readonly<{ cycle: AutonomousSourcingActivityCycleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");
  const { perApproved } = cycle;

  return (
    <div className="flex flex-col gap-1">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">{t("search")}</dt>
        <dd>
          <AutonomousSourcingSpendAmount cost={cycle.exa} />
        </dd>
        <dt className="text-muted-foreground">{t("agent")}</dt>
        <dd>
          <AutonomousSourcingSpendAmount cost={cycle.ai} />
        </dd>
        <dt className="font-medium">{t("total")}</dt>
        <dd className="font-medium">
          <AutonomousSourcingSpendAmount cost={cycle.total} />
        </dd>
        <dt className="text-muted-foreground">{t("perApproved")}</dt>
        <dd>
          {perApproved.kind === "none"
            ? t("perApprovedNone")
            : perApproved.includesUnknown
              ? t("perApprovedEstimate", { amount: perApproved.amountUsd })
              : t("perApprovedValue", { amount: perApproved.amountUsd })}
        </dd>
      </dl>
      {cycle.callsInFlight === 0 ? null : (
        <span className="type-caption text-muted-foreground">
          {t("inFlight", { count: cycle.callsInFlight })}
        </span>
      )}
    </div>
  );
}

function CyclesSection({
  view,
}: Readonly<{ view: AutonomousSourcingActivityView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");

  return (
    <section
      aria-labelledby="activity-cycles-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h3
          className="font-heading type-card-title font-semibold"
          id="activity-cycles-heading"
        >
          {t("heading")}
        </h3>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </div>
      {view.cycles.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptTextIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="hidden rounded-lg border bg-card sm:block">
            <Table scrollRegionLabel={t("label")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.cycle")}</TableHead>
                  <TableHead>{t("columns.found")}</TableHead>
                  <TableHead>{t("columns.review")}</TableHead>
                  <TableHead>{t("columns.spend")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.cycles.map((cycle) => (
                  <TableRow key={cycle.cycleId}>
                    <TableCell className="align-top whitespace-normal">
                      <CycleIdentity cycle={cycle} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CycleFound cycle={cycle} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CycleReview cycle={cycle} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <CycleSpend cycle={cycle} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul aria-label={t("label")} className="flex flex-col gap-3 sm:hidden">
            {view.cycles.map((cycle) => (
              <li
                className="flex flex-col gap-3 rounded-lg border bg-card p-3 type-body"
                key={cycle.cycleId}
              >
                <CycleIdentity cycle={cycle} />
                <CycleFound cycle={cycle} />
                <CycleReview cycle={cycle} />
                <CycleSpend cycle={cycle} />
              </li>
            ))}
          </ul>
        </>
      )}
      {view.cyclesTruncated ? (
        <p className="type-body text-muted-foreground">
          {t("truncated", { count: view.cycles.length })}
        </p>
      ) : null}
    </section>
  );
}

function OutsideKind({
  row,
}: Readonly<{ row: AutonomousSourcingOutsideCycleRowView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.other");

  return (
    <div className="flex flex-col gap-1">
      <span className="font-medium">{t(`kinds.${row.kind}`)}</span>
      <span className="type-caption text-muted-foreground">
        {t(`statuses.${row.status}`)}
      </span>
    </div>
  );
}

function OutsideCost({
  cost,
}: Readonly<{ cost: AutonomousSourcingOutsideCycleRowView["exa"] }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.other");

  return cost === null ? (
    <span className="text-muted-foreground">{t("notApplicable")}</span>
  ) : (
    <AutonomousSourcingSpendAmount cost={cost} />
  );
}

function OtherSection({
  view,
}: Readonly<{ view: AutonomousSourcingActivityView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.other");
  const activity = useTranslations("Product.AutonomousSourcing.role.activity");

  return (
    <section
      aria-labelledby="activity-other-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h3
          className="font-heading type-card-title font-semibold"
          id="activity-other-heading"
        >
          {t("heading")}
        </h3>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2 type-body">
        {view.month.parts
          .filter((part) => part.source !== "cycles")
          .map((part) => (
            <div className="flex flex-col gap-0.5" key={part.source}>
              <dt className="type-label text-muted-foreground">
                {activity(`month.sources.${part.source}`)}
              </dt>
              <dd>
                <AutonomousSourcingSpendAmount cost={part.total} />
              </dd>
            </div>
          ))}
      </dl>
      {view.other.length === 0 ? (
        <p className="type-body text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          <div className="hidden rounded-lg border bg-card sm:block">
            <Table scrollRegionLabel={t("label")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.kind")}</TableHead>
                  <TableHead>{t("columns.when")}</TableHead>
                  <TableHead>{t("columns.search")}</TableHead>
                  <TableHead>{t("columns.agent")}</TableHead>
                  <TableHead>{t("columns.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.other.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="align-top whitespace-normal">
                      <OutsideKind row={row} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <OutsideWhen createdAt={row.createdAt} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <OutsideCost cost={row.exa} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <OutsideCost cost={row.ai} />
                    </TableCell>
                    <TableCell className="align-top font-medium whitespace-normal">
                      <AutonomousSourcingSpendAmount cost={row.total} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul aria-label={t("label")} className="flex flex-col gap-3 sm:hidden">
            {view.other.map((row) => (
              <li
                className="flex flex-col gap-2 rounded-lg border bg-card p-3 type-body"
                key={row.id}
              >
                <OutsideKind row={row} />
                <OutsideWhen createdAt={row.createdAt} />
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="text-muted-foreground">
                    {t("columns.search")}
                  </dt>
                  <dd>
                    <OutsideCost cost={row.exa} />
                  </dd>
                  <dt className="text-muted-foreground">
                    {t("columns.agent")}
                  </dt>
                  <dd>
                    <OutsideCost cost={row.ai} />
                  </dd>
                  <dt className="font-medium">{t("columns.total")}</dt>
                  <dd className="font-medium">
                    <AutonomousSourcingSpendAmount cost={row.total} />
                  </dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
      {view.otherTruncated ? (
        <p className="type-body text-muted-foreground">
          {t("truncated", { count: view.other.length })}
        </p>
      ) : null}
    </section>
  );
}

function OutsideWhen({ createdAt }: Readonly<{ createdAt: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cycles");

  return <span>{t("started", { date: new Date(createdAt) })}</span>;
}

/**
 * A Role's Activity page: this month's spend and its cap, the cap form, every cycle with
 * its counts and cost, and the spend outside cycles. A read that failed is said to have
 * failed and draws no table, so nothing spent is never mistaken for an unread spend. The
 * layout above already holds the cycle panel with the Run next cycle now button, so this
 * page has none of its own.
 */
export function AutonomousSourcingActivityScreen({
  state,
}: Readonly<{
  state: Exclude<AutonomousSourcingActivityState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading type-section-title font-semibold">
          {t("title")}
        </h2>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </div>
      {state.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      ) : (
        <>
          <MonthSection view={state.view} />
          <AutonomousSourcingCapForm
            cap={state.view.cap}
            resetsAt={state.view.month.resetsAt}
            roleId={state.view.roleId}
          />
          <CyclesSection view={state.view} />
          <OtherSection view={state.view} />
        </>
      )}
    </div>
  );
}
