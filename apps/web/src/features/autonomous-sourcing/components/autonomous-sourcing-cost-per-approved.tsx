import { CircleAlertIcon, WalletIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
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
  AutonomousSourcingCostPerApprovedView,
  AutonomousSourcingOutcomeState,
  AutonomousSourcingOutcomeView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import { autonomousSourcingOutcomeMetricsMinSample } from "@provena/domain";

import {
  autonomousSourcingOutcomeCentUsd,
  isUnderOneCent,
} from "@/features/autonomous-sourcing/autonomous-sourcing-outcome-metrics-view-model";

import {
  AutonomousSourcingMetricsHeading as Heading,
  AutonomousSourcingMetricsStat as Stat,
  type AutonomousSourcingMetricsHeadingLevel as Level,
} from "./autonomous-sourcing-metrics-parts";

/**
 * One cost per approved candidate. An amount always carries how many costs are unknown beside it, and
 * says so when there are only a few approvals. A cost with no known amount reads "Unknown" and never as
 * nothing; no approvals reads as a dash with its words for a screen reader; a side that cannot be
 * compared says why and shows no number.
 */
export function AutonomousSourcingCostPerApprovedFigure({
  cost,
}: Readonly<{ cost: AutonomousSourcingCostPerApprovedView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cost.figure");

  switch (cost.kind) {
    case "no_chat_runs":
      return <span className="type-body">{t("noChatRuns")}</span>;
    case "not_comparable":
      return (
        <>
          <span className="type-card-title font-semibold">
            {t("notComparable")}
          </span>
          <span className="type-body">
            {cost.reason === "crustdata"
              ? t("notComparableCrustdata")
              : t("notComparableMixed")}
          </span>
        </>
      );
    case "no_approvals":
      return (
        <span className="type-card-title font-semibold">
          <span aria-hidden="true">{t("noApprovals")}</span>
          <span className="sr-only">{t("noApprovalsLabel")}</span>
        </span>
      );
    case "unknown":
      return (
        <>
          <span className="type-card-title font-semibold">
            {t("unknownHeadline")}
          </span>
          <span className="type-body">{t("unknownDetail")}</span>
          <span className="type-caption text-muted-foreground tabular-nums">
            {t("unknownCount", { count: cost.unknownCount })}
          </span>
        </>
      );
    case "amount":
      return (
        <>
          <span className="type-card-title font-semibold tabular-nums">
            {isUnderOneCent(cost.perApprovedUsd)
              ? t("lessThanCent", { floor: autonomousSourcingOutcomeCentUsd })
              : t("amount", { amount: cost.perApprovedUsd })}
          </span>
          <span className="type-caption text-muted-foreground tabular-nums">
            {t("unknownCount", { count: cost.unknownCount })}
          </span>
          {cost.fewApprovals ? (
            <span className="type-caption text-muted-foreground">
              {t("fewApprovals", { approved: cost.approved })}
            </span>
          ) : null}
        </>
      );
  }
}

function EngineSide({
  level,
  view,
}: Readonly<{ level: Level; view: AutonomousSourcingOutcomeView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cost.engine");
  const { engine } = view;

  return (
    <section
      aria-labelledby="metrics-cost-engine-heading"
      className="flex flex-col gap-2"
    >
      <Heading id="metrics-cost-engine-heading" level={level}>
        {t("heading")}
      </Heading>
      <p className="type-body text-muted-foreground tabular-nums">
        {t("approvals", { count: engine.approved })}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Stat
          caption={
            engine.countedAgainstCapUsd === null
              ? undefined
              : isUnderOneCent(engine.countedAgainstCapUsd)
                ? t("countedAgainstCapUnderCent", {
                    floor: autonomousSourcingOutcomeCentUsd,
                  })
                : t("countedAgainstCap", {
                    amount: engine.countedAgainstCapUsd,
                  })
          }
          label={t("searchAndJudging")}
        >
          <AutonomousSourcingCostPerApprovedFigure
            cost={engine.searchAndJudging}
          />
        </Stat>
        <Stat caption={t("setUpNote")} label={t("includingSetUp")}>
          <AutonomousSourcingCostPerApprovedFigure
            cost={engine.includingSetUp}
          />
        </Stat>
      </dl>
      <p className="type-body text-muted-foreground tabular-nums">
        {t("replay", {
          count: engine.replay.count,
          known: engine.replay.knownUsd,
          unknown: engine.replay.unknownCount,
        })}
      </p>
    </section>
  );
}

function ChatSide({
  level,
  view,
}: Readonly<{ level: Level; view: AutonomousSourcingOutcomeView }>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cost.chat");
  const { chat } = view;

  return (
    <section
      aria-labelledby="metrics-cost-chat-heading"
      className="flex flex-col gap-2"
    >
      <Heading id="metrics-cost-chat-heading" level={level}>
        {t("heading")}
      </Heading>
      <p className="type-body text-muted-foreground tabular-nums">
        {t("runs", { crust: chat.crustRuns, exa: chat.exaRuns })}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Stat
          caption={t("approvals", { count: chat.approved })}
          label={t("searchAndJudging")}
        >
          <AutonomousSourcingCostPerApprovedFigure
            cost={chat.searchAndJudging}
          />
        </Stat>
        <Stat
          caption={t("conversationApprovals", {
            count: chat.conversationApproved,
          })}
          label={t("includingConversation")}
        >
          <AutonomousSourcingCostPerApprovedFigure
            cost={chat.includingConversation}
          />
        </Stat>
      </dl>
      {chat.approvedOnCrustdataRuns > 0 ? (
        <p className="type-body text-muted-foreground tabular-nums">
          {t("onCrustdata", { count: chat.approvedOnCrustdataRuns })}
        </p>
      ) : null}
      {chat.unattributedAgentTurns > 0 ? (
        <p className="type-body text-muted-foreground tabular-nums">
          {t("unattributed", { count: chat.unattributedAgentTurns })}
        </p>
      ) : null}
    </section>
  );
}

function RolesTable({
  level,
  state,
}: Readonly<{
  level: Level;
  state: Extract<AutonomousSourcingOutcomeState, { status: "ready" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cost.roles");
  const titles = useTranslations("Product.AutonomousSourcing.metrics.roles");
  const { view } = state;

  if (view.perRole === null) return null;
  return (
    <section
      aria-labelledby="metrics-cost-roles-heading"
      className="flex flex-col gap-2"
    >
      <Heading id="metrics-cost-roles-heading" level={level}>
        {t("heading")}
      </Heading>
      <p className="type-body text-muted-foreground">{t("note")}</p>
      {state.roleTitles === "unavailable" ? (
        <Alert variant="warning">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{titles("titlesUnavailable.title")}</AlertTitle>
          <AlertDescription>
            {titles("titlesUnavailable.description")}
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table scrollRegionLabel={t("label")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("role")}</TableHead>
                <TableHead>{t("approved")}</TableHead>
                <TableHead>{t("engine")}</TableHead>
                <TableHead>{t("chat")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.perRole.map((row) => (
                <TableRow key={row.roleId}>
                  <TableCell className="align-top font-medium whitespace-normal">
                    {row.roleTitle === null ? (
                      titles("notListed")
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
                  <TableCell className="align-top tabular-nums">
                    {row.approved}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <span className="flex flex-col gap-0.5">
                      <AutonomousSourcingCostPerApprovedFigure
                        cost={row.engine}
                      />
                    </span>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <span className="flex flex-col gap-0.5">
                      <AutonomousSourcingCostPerApprovedFigure
                        cost={row.chat}
                      />
                    </span>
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

/**
 * The cost per approved candidate of autonomous sourcing beside that of chat-driven sourcing on the
 * same Roles. It fails on its own: an unavailable read says so here and leaves the sections beside it.
 */
export function AutonomousSourcingCostPerApproved({
  level,
  state,
  windowLabel,
}: Readonly<{
  level: Level;
  state: AutonomousSourcingOutcomeState;
  windowLabel: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.cost");
  const inner = (level + 1) as Level;

  return (
    <section
      aria-labelledby="metrics-cost-heading"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <Heading id="metrics-cost-heading" level={level}>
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
      ) : state.view.engine.approved === 0 &&
        state.view.chat.approved === 0 &&
        state.view.chat.conversationApproved === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WalletIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("empty.description", { window: windowLabel })}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <EngineSide level={inner} view={state.view} />
            <ChatSide level={inner} view={state.view} />
          </div>
          <RolesTable level={inner} state={state} />
          <section
            aria-labelledby="metrics-cost-cautions-heading"
            className="flex flex-col gap-1"
          >
            <Heading id="metrics-cost-cautions-heading" level={inner}>
              {t("cautions.heading")}
            </Heading>
            <ul className="flex list-disc flex-col gap-1 pl-5 type-body text-muted-foreground">
              <li>{t("cautions.floor")}</li>
              <li>{t("cautions.chatSearch")}</li>
              <li>
                {t("cautions.fewApprovals", {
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
