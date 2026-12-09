import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { DocumentTitle } from "@/components/document-title";
import { Badge } from "@/components/ui/badge";
import type { AutonomousSourcingRoleView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";

/** The Role's title and client, and the way back to the list of Roles. */
export function AutonomousSourcingRoleHeader({
  view,
}: Readonly<{ view: AutonomousSourcingRoleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role");

  return (
    <header className="flex flex-col gap-3 border-b bg-card px-4 py-4 sm:px-6">
      <DocumentTitle>{view.roleTitle}</DocumentTitle>
      <Breadcrumb aria-label={t("breadcrumbLabel")}>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink
              render={<Link href={"/beta/autonomous-sourcing" as Route} />}
            >
              {t("backToList")}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{view.roleTitle}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-display type-page-title font-normal tracking-page-title">
          {view.roleTitle}
        </h1>
        <Badge variant={view.enabled ? "success" : "secondary"}>
          {view.enabled ? t("enabledBadge") : t("disabledBadge")}
        </Badge>
      </div>
      <p className="type-body text-muted-foreground">{view.companyName}</p>
    </header>
  );
}
