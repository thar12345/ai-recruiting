import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2Progress } from "@/features/v2/kit/v2-progress";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import {
  sampleCompanyName,
  type ActiveRole,
  type ArchivedRole,
  type DraftRole,
} from "@/features/v2/sample-data/roles";
import {
  sampleAccount,
  type SampleCompanyId,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";
import { cn } from "@/lib/utils";

const outcomeTone = {
  hired: "positive",
  cancelled: "neutral",
} as const;

export type RolesTableView = "active" | "draft" | "archived";

const linkClassName =
  "inline-flex min-h-6 items-center rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

function RolesTableRegion({
  children,
  minWidthClassName,
  view,
}: Readonly<{
  children: ReactNode;
  minWidthClassName: string;
  view: RolesTableView;
}>) {
  const t = useTranslations("Product.Roles.table");

  return (
    <V2Card className="overflow-hidden">
      <div
        role="region"
        aria-label={t(`views.${view}.title`)}
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <V2Table className={minWidthClassName}>{children}</V2Table>
      </div>
    </V2Card>
  );
}

function RoleNameCell({
  companyId,
  companyName,
  roleId,
  title,
}: Readonly<{
  companyId: SampleCompanyId | null;
  companyName: string;
  roleId?: SampleRoleId;
  title: string;
}>) {
  return (
    <V2TableCell>
      {companyId === null ? (
        <>
          <span className="font-semibold">{title}</span>
          <div className="type-v2-small text-v2-muted-foreground">
            {companyName}
          </div>
        </>
      ) : (
        <>
          <Link
            href={v2Href(v2Routes.sourcing, {
              company: companyId,
              role: roleId,
            })}
            className={cn("font-semibold", linkClassName)}
          >
            {title}
          </Link>
          <div className="type-v2-small">
            <Link
              href={v2Href(v2Routes.sourcing, { company: companyId })}
              className={cn("text-v2-muted-foreground", linkClassName)}
            >
              {companyName}
            </Link>
          </div>
        </>
      )}
    </V2TableCell>
  );
}

function CplCell({ cpl }: Readonly<{ cpl: "account" | null }>) {
  const t = useTranslations("Product.Roles.table");

  return (
    <V2TableCell>
      {cpl === null ? (
        <span className="text-v2-muted-foreground">{t("unassigned")}</span>
      ) : (
        <span className="flex items-center gap-2 whitespace-nowrap">
          <span
            aria-hidden="true"
            className="flex size-6 items-center justify-center rounded-full bg-v2-accent type-v2-label font-semibold text-v2-accent-foreground"
          >
            {sampleAccount.initials}
          </span>
          {sampleAccount.name}
        </span>
      )}
    </V2TableCell>
  );
}

function HeaderRow({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <V2TableHeader>
      <V2TableRow className="border-t-0">{children}</V2TableRow>
    </V2TableHeader>
  );
}

function StageTag({ stage }: Readonly<{ stage: ActiveRole["stage"] }>) {
  const t = useTranslations("V2.Roles.stage");
  const table = useTranslations("Product.Roles.table");

  switch (stage.kind) {
    case "sourcing":
      return (
        <V2Tag tone="positive">{t("sourcing", { round: stage.round })}</V2Tag>
      );
    case "outreach":
      return (
        <V2Tag tone="positive">{t("outreach", { round: stage.round })}</V2Tag>
      );
    case "interviewing":
      return <V2Tag tone="positive">{t("interviewing")}</V2Tag>;
    case "paused":
      return <V2Tag tone="neutral">{table("paused")}</V2Tag>;
  }
}

function ActiveRow({ role }: Readonly<{ role: ActiveRole }>) {
  const t = useTranslations("V2.Roles");
  const health = useTranslations("Product.Roles.table.health");
  const paused = role.stage.kind === "paused";
  const reached = role.readyPool.count >= role.readyPool.target;

  return (
    <V2TableRow>
      <RoleNameCell
        companyId={role.companyId}
        companyName={sampleCompanyName(role.companyId)}
        roleId={role.roleId}
        title={role.title}
      />
      <V2TableCell>
        <StageTag stage={role.stage} />
      </V2TableCell>
      <V2TableCell className="min-w-35">
        <V2Progress
          value={role.readyPool.count}
          max={role.readyPool.target}
          label={t("readyPool.label", { title: role.title })}
          tone={paused ? "muted" : "accent"}
        />
        <div className="mt-1.5 type-v2-small text-v2-muted-foreground">
          {reached
            ? t("readyPool.targetReached")
            : t("readyPool.progress", {
                count: role.readyPool.count,
                target: role.readyPool.target,
              })}
        </div>
      </V2TableCell>
      <V2TableCell>
        {role.outreach.kind === "sending" ? (
          <>
            <div>
              {t("outreach.contacted", { count: role.outreach.contacted })}
            </div>
            <div className="type-v2-small text-v2-muted-foreground">
              {t("outreach.replied", { count: role.outreach.replied })}
            </div>
          </>
        ) : (
          <>
            <div>{t("outreach.templateAwaiting")}</div>
            <div className="type-v2-small text-v2-muted-foreground">
              {t("outreach.nothingSent")}
            </div>
          </>
        )}
      </V2TableCell>
      <V2TableCell>
        {role.withClient.pending === 0 ? (
          <span className="text-v2-muted-foreground">
            {health("pendingCount", { count: 0 })}
          </span>
        ) : (
          <>
            <div>
              {health("pendingCount", { count: role.withClient.pending })}
            </div>
            {role.withClient.businessDays === null ? null : role.withClient
                .overdue ? (
              <div className="mt-0.5">
                <V2Tag tone="warning">
                  {t("withClient.overdue", {
                    days: role.withClient.businessDays,
                  })}
                </V2Tag>
              </div>
            ) : (
              <div className="type-v2-small text-v2-muted-foreground">
                {t("withClient.age", { days: role.withClient.businessDays })}
              </div>
            )}
          </>
        )}
      </V2TableCell>
      <CplCell cpl={role.cpl} />
    </V2TableRow>
  );
}

export function ActiveRolesTable({
  roles,
}: Readonly<{ roles: readonly ActiveRole[] }>) {
  const t = useTranslations("V2.Roles.columns");

  return (
    <RolesTableRegion view="active" minWidthClassName="min-w-220">
      <HeaderRow>
        <V2TableHead>{t("role")}</V2TableHead>
        <V2TableHead>{t("stage")}</V2TableHead>
        <V2TableHead>{t("readyPool")}</V2TableHead>
        <V2TableHead>{t("outreach")}</V2TableHead>
        <V2TableHead>{t("withClient")}</V2TableHead>
        <V2TableHead>{t("cpl")}</V2TableHead>
      </HeaderRow>
      <V2TableBody>
        {roles.map((role) => (
          <ActiveRow key={role.id} role={role} />
        ))}
      </V2TableBody>
    </RolesTableRegion>
  );
}

export function DraftRolesTable({
  roles,
}: Readonly<{ roles: readonly DraftRole[] }>) {
  const t = useTranslations("V2.Roles");

  return (
    <RolesTableRegion view="draft" minWidthClassName="min-w-180">
      <HeaderRow>
        <V2TableHead>{t("columns.role")}</V2TableHead>
        <V2TableHead>{t("columns.setup")}</V2TableHead>
        <V2TableHead>{t("columns.missing")}</V2TableHead>
        <V2TableHead>{t("columns.cpl")}</V2TableHead>
      </HeaderRow>
      <V2TableBody>
        {roles.map((role) => (
          <V2TableRow key={role.id}>
            <RoleNameCell
              companyId={role.companyId}
              companyName={role.companyName}
              title={role.title}
            />
            <V2TableCell>
              <V2Tag tone="neutral">{t(`draft.setup.${role.setup}`)}</V2Tag>
            </V2TableCell>
            <V2TableCell>
              {role.missing.length === 0
                ? t("draft.nothingMissing")
                : role.missing
                    .map((item) => t(`draft.missing.${item}`))
                    .join(t("draft.separator"))}
            </V2TableCell>
            <CplCell cpl={role.cpl} />
          </V2TableRow>
        ))}
      </V2TableBody>
    </RolesTableRegion>
  );
}

export function ArchivedRolesTable({
  roles,
}: Readonly<{ roles: readonly ArchivedRole[] }>) {
  const t = useTranslations("V2.Roles");

  return (
    <RolesTableRegion view="archived" minWidthClassName="min-w-180">
      <HeaderRow>
        <V2TableHead>{t("columns.role")}</V2TableHead>
        <V2TableHead>{t("columns.outcome")}</V2TableHead>
        <V2TableHead>{t("columns.closed")}</V2TableHead>
        <V2TableHead>{t("columns.cpl")}</V2TableHead>
      </HeaderRow>
      <V2TableBody>
        {roles.map((role) => (
          <V2TableRow key={role.id}>
            <RoleNameCell
              companyId={role.companyId}
              companyName={sampleCompanyName(role.companyId)}
              title={role.title}
            />
            <V2TableCell>
              <V2Tag tone={outcomeTone[role.outcome]}>
                {t(`archived.outcome.${role.outcome}`)}
              </V2Tag>
            </V2TableCell>
            <V2TableCell>{role.closedOn}</V2TableCell>
            <CplCell cpl={role.cpl} />
          </V2TableRow>
        ))}
      </V2TableBody>
    </RolesTableRegion>
  );
}
