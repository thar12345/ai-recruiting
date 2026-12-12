import { CircleAlertIcon, FlaskConicalIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { DocumentTitle } from "@/components/document-title";
import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import type { AutonomousSourcingPolicyState } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-state";
import type {
  AutonomousSourcingHomeState,
  AutonomousSourcingHomeView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-state";

import { AutonomousSourcingPolicyPanel } from "./autonomous-sourcing-policy-panel";
import { AutonomousSourcingRolePersonasLink } from "./autonomous-sourcing-role-personas-link";
import { AutonomousSourcingRoleSwitch } from "./autonomous-sourcing-role-switch";

function ReadyList({ view }: Readonly<{ view: AutonomousSourcingHomeView }>) {
  const t = useTranslations("Product.AutonomousSourcing");

  return (
    <>
      <div className="rounded-lg border bg-card">
        <Table scrollRegionLabel={t("tableLabel")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("roleColumn")}</TableHead>
              <TableHead>{t("companyColumn")}</TableHead>
              <TableHead>{t("switchColumn")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.map((row) => (
              <TableRow key={row.roleId}>
                <TableCell className="font-medium whitespace-normal">
                  <Link
                    className="underline-offset-4 hover:underline"
                    href={`/beta/autonomous-sourcing/${row.roleId}` as Route}
                  >
                    {row.roleTitle}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">
                  {row.companyName}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {row.personaMode === "role_personas" ? (
                    <AutonomousSourcingRolePersonasLink
                      roleId={row.roleId}
                      roleTitle={row.roleTitle}
                    />
                  ) : (
                    <AutonomousSourcingRoleSwitch row={row} />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {view.truncated ? (
        <p className="type-body text-muted-foreground">{t("truncated")}</p>
      ) : null}
    </>
  );
}

export function AutonomousSourcingScreen({
  policy,
  state,
}: Readonly<{
  /**
   * The settings in force, read apart from the Roles: a failure to read, decode or show either leaves
   * the other. Both reads still rely on the current policy row, so a database that has none fails both.
   */
  policy: AutonomousSourcingPolicyState;
  state: AutonomousSourcingHomeState;
}>) {
  const t = useTranslations("Product.AutonomousSourcing");

  return (
    <div className="flex min-h-svh flex-col">
      <DocumentTitle>{t("title")}</DocumentTitle>
      <PageHeader
        action={
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={"/beta/autonomous-sourcing/metrics" as Route}
          >
            {t("metricsLink")}
          </Link>
        }
        description={t("description")}
        title={t("title")}
      />
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        {state.status === "unavailable" ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("unavailable.title")}</AlertTitle>
            <AlertDescription>{t("unavailable.description")}</AlertDescription>
          </Alert>
        ) : state.status === "empty" ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FlaskConicalIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("empty.title")}</EmptyTitle>
              <EmptyDescription>{t("empty.description")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ReadyList view={state.view} />
        )}
        <AutonomousSourcingPolicyPanel state={policy} />
      </div>
    </div>
  );
}
