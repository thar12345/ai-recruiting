import { useTranslations } from "next-intl";

import { V2ActionLink } from "../../kit/v2-action-link";
import { V2EmptyState } from "../../kit/v2-empty-state";
import { V2Progress } from "../../kit/v2-progress";
import { V2SectionCard } from "../../kit/v2-section-card";
import { V2Tag } from "../../kit/v2-tag";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "../../kit/v2-table-card";
import { v2Routes } from "../../shell/routes";
import type {
  HomeActiveRole,
  HomeNextStep,
  HomeStage,
} from "../../sample-data/home";
import { homeRoleLabel } from "../home-labels";
import { TableSkeleton } from "./home-skeletons";

function StageTag({ stage }: Readonly<{ stage: HomeStage }>) {
  const t = useTranslations("V2.Home.roles.stage");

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
  }
}

function NextStepText({ step }: Readonly<{ step: HomeNextStep }>) {
  const t = useTranslations("V2.Home.roles.nextStep");

  switch (step.kind) {
    case "review":
      return t("review", { count: step.count });
    case "approveTemplate":
      return t("approveTemplate");
    case "chaseBooking":
      return t("chaseBooking");
  }
}

function ApprovalProgress({
  role,
  title,
}: Readonly<{ role: HomeActiveRole; title: string }>) {
  const t = useTranslations("V2.Home.roles.progress");
  const { approvedThisWeek: approved, weeklyApprovalTarget: target } = role;

  return (
    <div className="flex min-w-36 flex-col gap-1.5">
      <V2Progress
        value={Math.min(approved, target)}
        max={target}
        label={t("label", { role: title, approved, target })}
      />
      <span className="type-v2-small text-v2-muted-foreground">
        {approved >= target ? t("reached") : t("value", { approved, target })}
      </span>
    </div>
  );
}

export function HomeActiveRoles({
  loading,
  roles,
}: Readonly<{ loading: boolean; roles: readonly HomeActiveRole[] }>) {
  const t = useTranslations("V2.Home.roles");

  return (
    <V2SectionCard
      title={t("title")}
      action={
        <V2ActionLink href={v2Routes.clients}>{t("allRoles")}</V2ActionLink>
      }
    >
      {loading ? <TableSkeleton /> : null}
      {!loading && roles.length === 0 ? (
        <div className="px-5 pb-5">
          <V2EmptyState title={t("empty")} />
        </div>
      ) : null}
      {!loading && roles.length > 0 ? (
        <div
          role="region"
          aria-label={t("scrollLabel")}
          tabIndex={0}
          className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
        >
          <V2Table className="min-w-140">
            <V2TableHeader>
              <tr>
                <V2TableHead>{t("columns.role")}</V2TableHead>
                <V2TableHead>{t("columns.stage")}</V2TableHead>
                <V2TableHead>{t("columns.approvedThisWeek")}</V2TableHead>
                <V2TableHead>{t("columns.nextStep")}</V2TableHead>
              </tr>
            </V2TableHeader>
            <V2TableBody>
              {roles.map((role) => {
                const { companyName, title } = homeRoleLabel(role.roleId);

                return (
                  <V2TableRow key={role.roleId}>
                    <V2TableCell>
                      <div className="font-semibold">{title}</div>
                      <div className="type-v2-small text-v2-muted-foreground">
                        {companyName}
                      </div>
                    </V2TableCell>
                    <V2TableCell>
                      <StageTag stage={role.stage} />
                    </V2TableCell>
                    <V2TableCell>
                      <ApprovalProgress role={role} title={title} />
                    </V2TableCell>
                    <V2TableCell>
                      <NextStepText step={role.nextStep} />
                    </V2TableCell>
                  </V2TableRow>
                );
              })}
            </V2TableBody>
          </V2Table>
        </div>
      ) : null}
    </V2SectionCard>
  );
}
