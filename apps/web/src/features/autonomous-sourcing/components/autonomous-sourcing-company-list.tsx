import {
  BuildingIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PowerOffIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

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
import { MarketTargetDisclosure } from "@/features/market-signals/components/market-target-signals";
import type {
  AutonomousSourcingCompaniesApprovalRuleView,
  AutonomousSourcingCompaniesEmptyKey,
  AutonomousSourcingCompaniesState,
  AutonomousSourcingListedCompanyView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";

import { AutonomousSourcingAddCompanyDialog } from "./autonomous-sourcing-add-company-dialog";
import { AutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";
import { AutonomousSourcingCompanyRowMenu } from "./autonomous-sourcing-company-row-menu";
import { AutonomousSourcingCycleRefresher } from "./autonomous-sourcing-cycle-refresher";
import { AutonomousSourcingExclusionSection } from "./autonomous-sourcing-exclusion-section";
import { AutonomousSourcingTargetListBuildStatus } from "./autonomous-sourcing-target-list-build-status";

function Status({
  company,
  rule,
}: Readonly<{
  company: AutonomousSourcingListedCompanyView;
  rule: AutonomousSourcingCompaniesApprovalRuleView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { status } = company;
  // The reason a rule excludes a company: the Member's own words when they gave
  // some, else who or what excluded it.
  const excludedBy = company.excludedBy;
  const excludedReason =
    excludedBy === null
      ? ""
      : excludedBy.note === null
        ? t(`exclusions.reasons.${excludedBy.kind}`)
        : t("exclusions.note", { note: excludedBy.note });
  switch (status.key) {
    case "droppedLowApproval":
      return t("status.droppedLowApproval", {
        decided: company.approval.decidedCount,
        percent: rule.maxApprovalPercent,
      });
    case "notIdentified":
      return t("status.notIdentified", {
        reason: company.addedByMember
          ? t(`memberReasons.${status.reason ?? "unknown"}`)
          : t(`reasons.${status.reason ?? "unknown"}`),
      });
    case "awaitingLookup":
      return t(
        company.addedByMember ? "status.checking" : "status.awaitingLookup",
      );
    case "searching":
    case "searchFailed":
      return t(`status.${status.key}`, { cycle: status.cycleNumber ?? 0 });
    case "searched":
      return t("status.searched", {
        cycle: status.cycleNumber ?? 0,
        profiles: status.profilesFound ?? 0,
      });
    case "excludedByRule":
      return t("status.excludedByRule", { reason: excludedReason });
    default:
      return t(`status.${status.key}`);
  }
}

/**
 * How many of the results the Members decided for this company they approved, and
 * for a pinned company below the drop bar, that it is searched anyway. Text, so no
 * meaning rests on colour.
 */
function Approval({
  company,
}: Readonly<{ company: AutonomousSourcingListedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { approvedCount, decidedCount, pinnedBelowBar } = company.approval;
  return (
    <>
      <span className="type-caption text-muted-foreground">
        {decidedCount === 0
          ? t("approval.none")
          : t("approval.rate", {
              approved: approvedCount,
              decided: decidedCount,
              percent: approvedCount / decidedCount,
            })}
      </span>
      {pinnedBelowBar ? (
        <span className="type-caption text-muted-foreground">
          {t("approval.pinnedBelowBar")}
        </span>
      ) : null}
    </>
  );
}

function Groups({
  company,
}: Readonly<{ company: AutonomousSourcingListedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  if (company.sources.length === 0) {
    return <span className="text-muted-foreground">{t("noGroup")}</span>;
  }
  return (
    <ul className="flex flex-wrap gap-1">
      {company.sources.map((source) => (
        <li key={source.group}>
          <Badge variant="outline">{t(`groups.${source.group}`)}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Reasons({
  company,
}: Readonly<{ company: AutonomousSourcingListedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  if (company.sources.length === 0) {
    return <span>{t("noReason")}</span>;
  }
  // With more than one group the reasons name theirs, so each reads on its own. A market
  // reason is the industries the company shares with the Role's companies, so its sentence
  // names the group already.
  const named = company.sources.length > 1;
  return (
    <ul className="flex flex-col gap-1">
      {company.sources.map((source) => (
        <li key={source.group}>
          {source.group === "market"
            ? t("marketReason", { reason: source.reason })
            : named
              ? t("reasonWithGroup", {
                  group: t(`groups.${source.group}`),
                  reason: source.reason,
                })
              : source.group === "member"
                ? t("memberReason", { reason: source.reason })
                : source.reason}
        </li>
      ))}
    </ul>
  );
}

function Rows({
  companies,
  rule,
}: Readonly<{
  companies: readonly AutonomousSourcingListedCompanyView[];
  rule: AutonomousSourcingCompaniesApprovalRuleView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  return (
    <Table scrollRegionLabel={t("tableLabel")}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.position")}</TableHead>
          <TableHead>{t("columns.company")}</TableHead>
          <TableHead>{t("columns.group")}</TableHead>
          <TableHead>{t("columns.reason")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>
            <span className="sr-only">{t("columns.actions")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {companies.map((company) => (
          <TableRow key={company.targetCompanyId}>
            <TableCell className="align-top">{company.position}</TableCell>
            <TableCell className="align-top whitespace-normal">
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium">{company.name}</span>
                  {company.pinned ? (
                    <Badge variant="secondary">{t("badges.pinned")}</Badge>
                  ) : null}
                  {company.removed ? (
                    <Badge variant="outline">{t("badges.removed")}</Badge>
                  ) : null}
                  {company.excludedBy === null ? null : (
                    <Badge variant="outline">{t("badges.excluded")}</Badge>
                  )}
                </span>
                <span className="text-muted-foreground">
                  {company.domain ?? t("noWebsite")}
                </span>
                <MarketTargetDisclosure cell={company.market} />
              </div>
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <Groups company={company} />
            </TableCell>
            <TableCell className="align-top whitespace-normal text-muted-foreground">
              <Reasons company={company} />
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <div className="flex flex-col gap-1">
                <span>
                  <Status company={company} rule={rule} />
                </span>
                <Approval company={company} />
              </div>
            </TableCell>
            <TableCell className="align-top">
              <AutonomousSourcingCompanyRowMenu company={company} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const emptyCopy = {
  buildFailed: "buildFailed",
  building: "building",
  none: "empty",
  noCompanies: "noCompanies",
  off: "engineOff",
} as const satisfies Record<AutonomousSourcingCompaniesEmptyKey, string>;

function EmptyState({
  emptyKey,
}: Readonly<{ emptyKey: AutonomousSourcingCompaniesEmptyKey }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const copy = emptyCopy[emptyKey];
  const Icon =
    emptyKey === "off"
      ? PowerOffIcon
      : emptyKey === "building"
        ? LoaderCircleIcon
        : emptyKey === "buildFailed"
          ? CircleAlertIcon
          : BuildingIcon;
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t(`${copy}.title`)}</EmptyTitle>
        <EmptyDescription>{t(`${copy}.description`)}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * Every company the engine plans to search for the Role, in the order the cycle
 * planner takes them, each with a menu to pin, unpin, exclude, remove or restore
 * it, and below them the Role's exclusion list. A Member can add a company from
 * the dialog above the list; the page refreshes while a company a Member added is
 * still being checked or the list is being built, so the row, the dialog and the
 * build status follow the worker. The build status and its Refresh button sit
 * above the list in every state. Pinned,
 * removed and excluded are words, group, reason and status are text, so no
 * meaning rests on colour. The Add company dialog and the exclusion list are drawn
 * in every state the page can be in, including no companies and the engine off. A
 * failed read is an alert, never an empty list.
 */
export function AutonomousSourcingCompanyList({
  roleId,
  state,
}: Readonly<{
  roleId: string;
  state: Exclude<AutonomousSourcingCompaniesState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const market = useTranslations("Product.MarketSignals.target");

  if (state.status === "unavailable") {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("unavailable.title")}</AlertTitle>
        <AlertDescription>{t("unavailable.description")}</AlertDescription>
      </Alert>
    );
  }

  const {
    approvalRule,
    buildPanel,
    companies,
    emptyKey,
    enabled,
    exclusions,
    marketAvailable,
    truncated,
  } = state.view;
  const building =
    buildPanel.status === "loaded" && buildPanel.build?.key === "running";
  const checking = companies.some(
    (company) =>
      company.addedByMember &&
      !company.removed &&
      company.excludedBy === null &&
      company.status.key === "awaitingLookup",
  );

  return (
    <AutonomousSourcingCompanyEdits roleId={roleId}>
      <AutonomousSourcingCycleRefresher active={checking || building} />
      <AutonomousSourcingTargetListBuildStatus
        panel={buildPanel}
        roleId={roleId}
      />
      <div>
        <AutonomousSourcingAddCompanyDialog
          companies={companies}
          roleId={roleId}
        />
      </div>
      {emptyKey !== null ? (
        <EmptyState emptyKey={emptyKey} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="type-body text-muted-foreground">{t("description")}</p>
          <p className="type-body text-muted-foreground">
            {t("approvalNote", {
              decided: approvalRule.minDecisions,
              percent: approvalRule.maxApprovalPercent,
            })}
          </p>
          {enabled ? null : (
            <Alert>
              <PowerOffIcon aria-hidden="true" />
              <AlertTitle>{t("engineOff.title")}</AlertTitle>
              <AlertDescription>{t("engineOff.description")}</AlertDescription>
            </Alert>
          )}
          {marketAvailable ? null : (
            <Alert>
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{market("unavailableTitle")}</AlertTitle>
              <AlertDescription>
                {market("unavailableDescription")}
              </AlertDescription>
            </Alert>
          )}
          <div className="rounded-lg border bg-card">
            <Rows companies={companies} rule={approvalRule} />
          </div>
          {truncated ? (
            <p className="type-body text-muted-foreground">
              {t("truncated", { count: companies.length })}
            </p>
          ) : null}
        </div>
      )}
      <AutonomousSourcingExclusionSection view={exclusions} />
    </AutonomousSourcingCompanyEdits>
  );
}
