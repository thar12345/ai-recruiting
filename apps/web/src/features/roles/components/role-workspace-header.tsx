"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type {
  RoleLifecycleStatus,
  RoleWorkspaceTabGate,
} from "@provena/domain";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  LinkPendingHint,
  NavigationPendingStatus,
  useOptimisticNavigationTarget,
} from "@/components/product/navigation-pending";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type { RoleLifecycleStatus } from "@provena/domain";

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

const currentPageAriaValue = "page" as const;
const lockedTabsDescriptionId = "role-workspace-locked-tabs-description";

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
  companyName: string;
  companySlug: string;
  roleId: string;
  roleTitle: string;
  lifecycleStatus: RoleLifecycleStatus;
  tabGate: RoleWorkspaceTabGate;
  className?: string;
};

export function RoleWorkspaceHeader({
  activeTab,
  companyName,
  companySlug,
  roleId,
  roleTitle,
  lifecycleStatus,
  tabGate,
  className,
}: RoleWorkspaceHeaderProps) {
  const pathname = usePathname();
  const t = useTranslations("Product.Role");
  const currentTab = activeTab ?? inferActiveTab(pathname);
  // The tab just clicked, drawn as current until the server's page arrives.
  const [selectedTab, chooseTab] = useOptimisticNavigationTarget(currentTab);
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
  }[lifecycleStatus];
  const pendingTab =
    selectedTab === currentTab
      ? undefined
      : workspaceTabs.find((tab) => tab.id === selectedTab);
  const roleRoot = `/roles/${roleId}`;
  const lockedTabsDescription =
    tabGate.state === "locked"
      ? t(
          tabGate.reason === "brain_unavailable"
            ? "header.gate.brainUnavailable"
            : "header.gate.brainNotApproved",
        )
      : undefined;

  return (
    <header className={cn("border-b bg-card px-4 pt-4 md:px-6", className)}>
      <div className="flex flex-col gap-3">
        <Breadcrumb aria-label={t("header.breadcrumbLabel")}>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink
                render={<Link href={`/companies/${companySlug}` as Route} />}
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
          <h1 className="font-display type-page-title font-normal tracking-page-title">
            {roleTitle}
          </h1>
          <Badge variant={lifecycleBadge.variant}>{lifecycleBadge.label}</Badge>
        </div>

        <nav aria-label={t("header.tabsLabel")}>
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {workspaceTabs.map((tab) => {
              const isSelected = selectedTab === tab.id;
              const isLocked =
                tabGate.state === "locked" && tab.id !== "overview";

              if (isLocked) {
                return (
                  <Button
                    key={tab.id}
                    variant="ghost"
                    className="rounded-none"
                    disabled
                    aria-describedby={lockedTabsDescriptionId}
                  >
                    {t(tab.labelKey)}
                  </Button>
                );
              }

              return (
                <Link
                  key={tab.id}
                  href={`${roleRoot}${tab.suffix}` as Route}
                  aria-current={isSelected ? currentPageAriaValue : undefined}
                  onNavigate={() => chooseTab(tab.id)}
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    "rounded-none border-x-0 border-t-0 border-b-2 border-transparent",
                    { "border-primary": isSelected },
                  )}
                >
                  {t(tab.labelKey)}
                  <LinkPendingHint />
                </Link>
              );
            })}
          </div>
          <NavigationPendingStatus
            target={pendingTab === undefined ? null : t(pendingTab.labelKey)}
          />
          {lockedTabsDescription ? (
            <p
              id={lockedTabsDescriptionId}
              className="mt-2 type-body text-muted-foreground"
            >
              {lockedTabsDescription}
            </p>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
