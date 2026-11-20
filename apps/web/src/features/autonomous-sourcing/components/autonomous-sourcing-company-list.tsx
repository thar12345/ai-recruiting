import { BuildingIcon, CircleAlertIcon, PowerOffIcon } from "lucide-react";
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
import type {
  AutonomousSourcingCompaniesEmptyKey,
  AutonomousSourcingCompaniesState,
  AutonomousSourcingCompanyStatusView,
  AutonomousSourcingListedCompanyView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";

import { AutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";
import { AutonomousSourcingCompanyRowMenu } from "./autonomous-sourcing-company-row-menu";

function Status({
  status,
}: Readonly<{ status: AutonomousSourcingCompanyStatusView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  switch (status.key) {
    case "notIdentified":
      return t("status.notIdentified", {
        reason: t(`reasons.${status.reason ?? "unknown"}`),
      });
    case "searching":
    case "searchFailed":
      return t(`status.${status.key}`, { cycle: status.cycleNumber ?? 0 });
    case "searched":
      return t("status.searched", {
        cycle: status.cycleNumber ?? 0,
        profiles: status.profilesFound ?? 0,
      });
    default:
      return t(`status.${status.key}`);
  }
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
  // With more than one group the reasons name theirs, so each reads on its own.
  const named = company.sources.length > 1;
  return (
    <ul className="flex flex-col gap-1">
      {company.sources.map((source) => (
        <li key={source.group}>
          {named
            ? t("reasonWithGroup", {
                group: t(`groups.${source.group}`),
                reason: source.reason,
              })
            : source.reason}
        </li>
      ))}
    </ul>
  );
}

function Rows({
  companies,
}: Readonly<{ companies: readonly AutonomousSourcingListedCompanyView[] }>) {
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
                </span>
                <span className="text-muted-foreground">
                  {company.domain ?? t("noWebsite")}
                </span>
              </div>
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <Groups company={company} />
            </TableCell>
            <TableCell className="align-top whitespace-normal text-muted-foreground">
              <Reasons company={company} />
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <Status status={company.status} />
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

function EmptyState({
  emptyKey,
}: Readonly<{ emptyKey: AutonomousSourcingCompaniesEmptyKey }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const copy =
    emptyKey === "off"
      ? "engineOff"
      : emptyKey === "none"
        ? "empty"
        : "noCompanies";
  const Icon = emptyKey === "off" ? PowerOffIcon : BuildingIcon;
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
 * planner takes them, each with a menu to pin, unpin, remove or restore it. Pinned
 * and removed are words, group, reason and status are text, so no meaning rests on
 * colour. A failed read is an alert, never an empty list.
 */
export function AutonomousSourcingCompanyList({
  roleId,
  state,
}: Readonly<{
  roleId: string;
  state: Exclude<AutonomousSourcingCompaniesState, { status: "not_found" }>;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");

  if (state.status === "unavailable") {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("unavailable.title")}</AlertTitle>
        <AlertDescription>{t("unavailable.description")}</AlertDescription>
      </Alert>
    );
  }

  const { companies, emptyKey, enabled, truncated } = state.view;
  if (emptyKey !== null) return <EmptyState emptyKey={emptyKey} />;

  return (
    <div className="flex flex-col gap-4">
      <p className="type-body text-muted-foreground">{t("description")}</p>
      {enabled ? null : (
        <Alert>
          <PowerOffIcon aria-hidden="true" />
          <AlertTitle>{t("engineOff.title")}</AlertTitle>
          <AlertDescription>{t("engineOff.description")}</AlertDescription>
        </Alert>
      )}
      <AutonomousSourcingCompanyEdits roleId={roleId}>
        <div className="rounded-lg border bg-card">
          <Rows companies={companies} />
        </div>
      </AutonomousSourcingCompanyEdits>
      {truncated ? (
        <p className="type-body text-muted-foreground">
          {t("truncated", { count: companies.length })}
        </p>
      ) : null}
    </div>
  );
}
