"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  RoleBrainStatus,
  RoleLifecycleStatus,
  RoleOverviewModel,
  RoleWorkspaceState,
} from "@/features/roles/overview-fixtures";
import {
  roleOverviewFixture,
  roleOverviewModelsByState,
} from "@/features/roles/overview-fixtures";
import { cn } from "@/lib/utils";

export type {
  RoleBrainStatus,
  RoleLifecycleStatus,
  RoleOverviewModel,
  RoleWorkspaceState,
} from "@/features/roles/overview-fixtures";

export type RoleWorkspaceTab =
  "overview" | "sourcing" | "candidates" | "outreach";

type RoleWorkspaceRoute = "" | "/sourcing" | "/candidates" | "/outreach";

type WorkspaceTabItem = {
  id: RoleWorkspaceTab;
  suffix: RoleWorkspaceRoute;
  labelKey:
    | "header.tabs.overview"
    | "header.tabs.sourcing"
    | "header.tabs.candidates"
    | "header.tabs.outreach";
};

const workspaceTabs = [
  {
    id: "overview",
    suffix: "",
    labelKey: "header.tabs.overview",
  },
  {
    id: "sourcing",
    suffix: "/sourcing",
    labelKey: "header.tabs.sourcing",
  },
  {
    id: "candidates",
    suffix: "/candidates",
    labelKey: "header.tabs.candidates",
  },
  {
    id: "outreach",
    suffix: "/outreach",
    labelKey: "header.tabs.outreach",
  },
] as const satisfies readonly WorkspaceTabItem[];

function inferActiveTab(pathname: string): RoleWorkspaceTab {
  if (pathname.endsWith("/sourcing")) {
    return "sourcing";
  }

  if (pathname.endsWith("/candidates")) {
    return "candidates";
  }

  if (pathname.endsWith("/outreach")) {
    return "outreach";
  }

  return "overview";
}

export type RoleWorkspaceHeaderProps = {
  activeTab?: RoleWorkspaceTab;
  companyId?: string;
  companyName?: string;
  roleId?: string;
  roleTitle?: string;
  model?: RoleOverviewModel;
  lifecycleStatus?: RoleLifecycleStatus;
  brainStatus?: RoleBrainStatus;
  /** @deprecated Prefer model for new feature work. */
  state?: RoleWorkspaceState;
  className?: string;
};

export function RoleWorkspaceHeader({
  activeTab,
  companyId = roleOverviewFixture.role.companyId,
  companyName = roleOverviewFixture.role.company,
  roleId,
  roleTitle = roleOverviewFixture.role.title,
  model,
  lifecycleStatus,
  brainStatus,
  state = "active",
  className,
}: RoleWorkspaceHeaderProps) {
  const pathname = usePathname();
  const t = useTranslations("Product.Role");
  const selectedTab = activeTab ?? inferActiveTab(pathname);
  const legacyModel = roleOverviewModelsByState[state];
  const resolvedLifecycleStatus =
    lifecycleStatus ?? model?.lifecycleStatus ?? legacyModel.lifecycleStatus;
  const resolvedBrainStatus =
    brainStatus ?? model?.setup.brainStatus ?? legacyModel.setup.brainStatus;
  const lifecycleBadge = {
    active: {
      label: t("header.status.active"),
      variant: "success" as const,
    },
    archived: {
      label: t("header.status.archived"),
      variant: "outline" as const,
    },
    draft: {
      label: t("header.status.draft"),
      variant: "secondary" as const,
    },
    paused: {
      label: t("header.status.paused"),
      variant: "warning" as const,
    },
  }[resolvedLifecycleStatus];
  const resolvedRoleId =
    roleId ?? pathname.match(/^\/roles\/([^/]+)/)?.[1] ?? "demo-role";
  const roleRoot = `/roles/${resolvedRoleId}`;

  return (
    <header className={cn("border-b bg-card px-4 pt-4 md:px-6", className)}>
      <div className="flex flex-col gap-3">
        <Breadcrumb aria-label={t("header.breadcrumbLabel")}>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink
                render={<Link href={`/companies/${companyId}` as Route} />}
              >
                {companyName}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{roleTitle}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-heading type-page-title font-bold tracking-page-title">
            {roleTitle}
          </h1>
          <Badge variant={lifecycleBadge.variant}>{lifecycleBadge.label}</Badge>
        </div>

        <nav aria-label={t("header.tabsLabel")}>
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {workspaceTabs.map((tab) => {
              const isSelected = selectedTab === tab.id;
              const isLocked =
                resolvedBrainStatus !== "approved" && tab.id !== "overview";

              if (isLocked) {
                return (
                  <Button
                    key={tab.id}
                    variant="ghost"
                    className="rounded-none"
                    disabled
                  >
                    {t(tab.labelKey)}
                  </Button>
                );
              }

              return (
                <Button
                  key={tab.id}
                  variant="ghost"
                  className={cn(
                    "rounded-none border-x-0 border-t-0 border-b-2 border-transparent",
                    { "border-primary": isSelected },
                  )}
                  render={
                    <Link
                      href={`${roleRoot}${tab.suffix}` as Route}
                      aria-current={isSelected}
                    />
                  }
                  nativeButton={false}
                >
                  {t(tab.labelKey)}
                </Button>
              );
            })}
          </div>
        </nav>
      </div>
    </header>
  );
}
