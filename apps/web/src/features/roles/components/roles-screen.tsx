"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { useTranslations } from "next-intl";
import { BriefcaseBusinessIcon, CircleAlertIcon } from "lucide-react";

import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { CreateRoleDialog } from "@/features/roles/components/create-role-dialog";
import type {
  RoleDashboardRowView,
  RolesDashboardView,
  RolesPageState,
} from "@/features/roles/roles-page-data";

function RoleHealth({ row }: { row: RoleDashboardRowView }) {
  const t = useTranslations("Product.Roles");
  const { health } = row;
  const pendingCount = t("table.health.pendingCount", {
    count: health.pendingCount,
  });
  const pendingAge =
    health.pendingCount === 0
      ? null
      : health.oldestPendingBusinessDays === null
        ? t("table.health.pendingAgeUnavailable")
        : t("table.health.pendingAge", {
            days: health.oldestPendingBusinessDays,
          });
  const approvalInstruction = t(
    health.approvalSignal === "behind_target"
      ? "table.health.approvalBehind"
      : "table.health.approvalOnTarget",
  );
  const pendingInstruction = t(
    health.pendingSignal === "overdue"
      ? "table.health.pendingOverdue"
      : health.pendingSignal === "current"
        ? "table.health.pendingCurrent"
        : "table.health.pendingNone",
  );
  const pendingDisplay =
    pendingAge === null
      ? pendingCount
      : t("table.health.pendingWithAge", {
          count: pendingCount,
          age: pendingAge,
        });

  return (
    <div className="flex min-w-72 flex-col items-start gap-1.5 whitespace-normal">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant={
            health.approvalSignal === "behind_target" ? "warning" : "success"
          }
        >
          {t("table.health.approved", {
            approved: health.approvedThisWeek,
            target: health.weeklyTarget,
          })}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {approvalInstruction}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">
          {t("table.health.submitted", {
            count: health.totalSubmitted,
          })}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {t("table.health.submittedInstruction")}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant={
            health.pendingSignal === "overdue" ? "destructive" : "outline"
          }
        >
          {pendingDisplay}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {pendingInstruction}
        </span>
      </div>
    </div>
  );
}

function RoleTableRow({ row }: { row: RoleDashboardRowView }) {
  const router = useRouter();
  const t = useTranslations("Product.Roles");
  const roleHref = `/roles/${row.roleId}` as Route;

  function navigateFromRow(event: MouseEvent<HTMLTableRowElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof Element &&
        event.target.closest("a,button,input,select,textarea") !== null)
    ) {
      return;
    }
    router.push(roleHref);
  }

  return (
    <TableRow className="cursor-pointer" onClick={navigateFromRow}>
      <TableCell>
        <div className="flex items-center gap-2">
          <Link
            href={roleHref}
            className="font-medium hover:underline hover:underline-offset-4"
          >
            {row.title}
          </Link>
          {row.status === "paused" ? (
            <Badge variant="warning">{t("table.paused")}</Badge>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <Link
          href={`/companies/${row.company.slug}` as Route}
          className="text-muted-foreground hover:text-foreground"
        >
          {row.company.name}
        </Link>
      </TableCell>
      <TableCell>
        <RoleHealth row={row} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {row.activity.availability === "available" ? (
          t("table.activity.value", {
            contacted: row.activity.contactedCount,
            inSequence: row.activity.inSequenceCount,
          })
        ) : (
          <span className="text-muted-foreground">
            {t("table.activity.unavailable")}
          </span>
        )}
      </TableCell>
      <TableCell>{row.assigneeLabel ?? t("table.unassigned")}</TableCell>
    </TableRow>
  );
}

function RolesTable({
  filter,
  rows,
}: {
  filter: RolesDashboardView["filter"];
  rows: readonly RoleDashboardRowView[];
}) {
  const t = useTranslations("Product.Roles");
  const copy = {
    active: {
      description: t("table.views.active.description"),
      title: t("table.views.active.title"),
    },
    archived: {
      description: t("table.views.archived.description"),
      title: t("table.views.archived.title"),
    },
    draft: {
      description: t("table.views.draft.description"),
      title: t("table.views.draft.title"),
    },
  }[filter];
  const descriptionId = `roles-${filter}-table-description`;

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="sr-only">
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription id={descriptionId}>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table
          aria-label={copy.title}
          aria-describedby={descriptionId}
          scrollRegionLabel={copy.title}
        >
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.columns.role")}</TableHead>
              <TableHead>{t("table.columns.company")}</TableHead>
              <TableHead>{t("table.columns.health")}</TableHead>
              <TableHead className="text-right">
                {t("table.columns.activity")}
              </TableHead>
              <TableHead>{t("table.columns.assignee")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <RoleTableRow key={row.roleId} row={row} />
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function LifecycleEmptyState({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  return (
    <Card>
      <CardHeader className="sr-only">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BriefcaseBusinessIcon />
            </EmptyMedia>
            <EmptyTitle>{title}</EmptyTitle>
            <EmptyDescription>{description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  );
}

const filterHref = {
  active: "/roles",
  archived: "/roles?status=archived",
  draft: "/roles?status=draft",
} as const satisfies Record<"active" | "archived" | "draft", Route>;

export function RolesScreen({ state }: { state: RolesPageState }) {
  const t = useTranslations("Product.Roles");

  if (state.status === "unavailable") {
    return (
      <div className="flex min-h-svh flex-col">
        <PageHeader
          title={t("title")}
          action={<CreateRoleDialog companies={[]} />}
        />
        <div className="p-4 sm:p-6">
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>{t("unavailable.title")}</AlertTitle>
            <AlertDescription>{t("unavailable.description")}</AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  const { view } = state;
  const emptyCopy = {
    active: {
      title: t("empty.active.title"),
      description: t("empty.active.description"),
    },
    archived: {
      title: t("empty.archived.title"),
      description: t("empty.archived.description"),
    },
    draft: {
      title: t("empty.draft.title"),
      description: t("empty.draft.description"),
    },
  }[view.filter];

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        title={t("title")}
        action={<CreateRoleDialog companies={view.companyOptions} />}
      />
      <Tabs value={view.filter} className="min-w-0 flex-1 gap-0">
        <div className="border-b bg-card px-4 sm:px-6">
          <TabsList variant="line">
            <TabsTrigger
              value="active"
              render={<Link href={filterHref.active} />}
              nativeButton={false}
            >
              {t("tabs.active", { count: view.counts.active })}
            </TabsTrigger>
            <TabsTrigger
              value="draft"
              render={<Link href={filterHref.draft} />}
              nativeButton={false}
            >
              {t("tabs.draft", { count: view.counts.draft })}
            </TabsTrigger>
            <TabsTrigger
              value="archived"
              render={<Link href={filterHref.archived} />}
              nativeButton={false}
            >
              {t("tabs.archived", { count: view.counts.archived })}
            </TabsTrigger>
          </TabsList>
        </div>
        <div className="p-4 sm:p-6">
          <TabsContent value={view.filter}>
            {view.rows.length === 0 ? (
              <LifecycleEmptyState
                title={emptyCopy.title}
                description={emptyCopy.description}
              />
            ) : (
              <RolesTable filter={view.filter} rows={view.rows} />
            )}
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
