import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { v2PillVariants } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import { RoleStageTag } from "@/features/v2/roles/components/role-stage-tag";
import { sampleRoleDetails } from "@/features/v2/sample-data/clients";
import { sampleMcpRecords } from "@/features/v2/sample-data/mcp";
import {
  sampleCompanyName,
  type ActiveRole,
  type ArchivedRole,
  type DraftRole,
} from "@/features/v2/sample-data/roles";
import { sampleAccount } from "@/features/v2/sample-data/shared";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

export type ClientsDetailRole =
  | Readonly<{ kind: "active"; role: ActiveRole }>
  | Readonly<{ kind: "draft"; role: DraftRole }>
  | Readonly<{ kind: "archived"; role: ArchivedRole }>;

const openInScreens = [
  "sourcing",
  "outreach",
  "triage",
  "candidates",
  "mcp",
] as const;

function Field({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="type-v2-small text-v2-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

function CplValue({ cpl }: Readonly<{ cpl: "account" | null }>) {
  const t = useTranslations("V2.Clients.detail");

  return cpl === null ? (
    <span className="text-v2-muted-foreground">{t("unassigned")}</span>
  ) : (
    sampleAccount.name
  );
}

function ActiveFields({ role }: Readonly<{ role: ActiveRole }>) {
  const t = useTranslations("V2.Clients.detail");
  const format = useFormatter();
  const details = sampleRoleDetails[role.roleId];
  const brain = sampleMcpRecords[role.companyId].roleBrains[role.roleId];

  return (
    <>
      <Field label={t("fields.cpl")}>
        <CplValue cpl={role.cpl} />
      </Field>
      <Field label={t("fields.hiringManager")}>
        {t("hiringManagerValue", details.hiringManager)}
      </Field>
      <Field label={t("fields.location")}>{details.location}</Field>
      <Field label={t("fields.salaryBand")}>{details.salaryBand}</Field>
      <Field label={t("fields.roleBrain")}>
        {brain === undefined
          ? t("roleBrainNone")
          : brain.updatedAt === null
            ? t("roleBrainUndated", { version: brain.version })
            : t("roleBrainVersion", {
                version: brain.version,
                date: format.dateTime(new Date(brain.updatedAt), "dayMonth"),
              })}
      </Field>
      <Field label={t("fields.opened")}>
        {format.dateTime(new Date(details.openedOn), "shortDate")}
      </Field>
    </>
  );
}

function DraftFields({ role }: Readonly<{ role: DraftRole }>) {
  const t = useTranslations("V2.Clients.detail");
  const roles = useTranslations("V2.Roles");

  return (
    <>
      <Field label={t("fields.cpl")}>
        <CplValue cpl={role.cpl} />
      </Field>
      <Field label={t("fields.setup")}>
        {roles(`draft.setup.${role.setup}`)}
      </Field>
      <Field label={t("fields.missing")}>
        {role.missing.length === 0
          ? roles("draft.nothingMissing")
          : role.missing
              .map((item) => roles(`draft.missing.${item}`))
              .join(roles("draft.separator"))}
      </Field>
    </>
  );
}

function ArchivedFields({ role }: Readonly<{ role: ArchivedRole }>) {
  const t = useTranslations("V2.Clients.detail");

  return (
    <>
      <Field label={t("fields.cpl")}>
        <CplValue cpl={role.cpl} />
      </Field>
      <Field label={t("fields.closed")}>{role.closedOn}</Field>
    </>
  );
}

function StatusTag({ detail }: Readonly<{ detail: ClientsDetailRole }>) {
  const t = useTranslations("V2.Clients.detail");
  const roles = useTranslations("V2.Roles");

  switch (detail.kind) {
    case "active":
      return <RoleStageTag stage={detail.role.stage} />;
    case "draft":
      return <V2Tag tone="neutral">{t("draftTag")}</V2Tag>;
    case "archived":
      return (
        <V2Tag tone={detail.role.outcome === "hired" ? "positive" : "neutral"}>
          {roles(`archived.outcome.${detail.role.outcome}`)}
        </V2Tag>
      );
  }
}

/**
 * One role: its name, company and stage, what is known about it, and links to
 * the screens that work it. A draft says what it is missing and an archived
 * role when it closed; neither has screens to work it in.
 */
export function RoleDetail({
  detail,
}: Readonly<{ detail: ClientsDetailRole }>) {
  const t = useTranslations("V2.Clients.detail");
  const nav = useTranslations("V2.Shell.nav");
  const titleId = useId();
  const openInId = useId();
  const { role } = detail;
  const companyName =
    detail.kind === "draft"
      ? detail.role.companyName
      : sampleCompanyName(detail.role.companyId);

  return (
    <section aria-labelledby={titleId}>
      <V2Card className="flex flex-col gap-5 p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="type-v2-section-title wrap-anywhere">
              {role.title}
            </h2>
            <p className="wrap-anywhere text-v2-muted-foreground">
              {companyName}
            </p>
          </div>
          <StatusTag detail={detail} />
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 border-t border-v2-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {detail.kind === "active" ? (
            <ActiveFields role={detail.role} />
          ) : detail.kind === "draft" ? (
            <DraftFields role={detail.role} />
          ) : (
            <ArchivedFields role={detail.role} />
          )}
        </dl>
        {detail.kind === "active" ? (
          <div
            role="group"
            aria-labelledby={openInId}
            className="flex flex-wrap items-center gap-2 border-t border-v2-border pt-4"
          >
            <span id={openInId} className="text-v2-muted-foreground">
              {t("openIn")}
            </span>
            {openInScreens.map((screen) => (
              <Link
                key={screen}
                href={v2Href(v2Routes[screen], {
                  company: detail.role.companyId,
                  role: detail.role.roleId,
                })}
                className={v2PillVariants({
                  variant: "secondary",
                  size: "compact",
                })}
              >
                {nav(screen)}
              </Link>
            ))}
          </div>
        ) : null}
      </V2Card>
    </section>
  );
}
