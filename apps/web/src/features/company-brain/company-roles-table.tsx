import Link from "next/link";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CompanyRolesPanelState } from "@/features/company-brain/company-brain-data";

export function CompanyRolesTable({
  state,
}: {
  state: CompanyRolesPanelState;
}) {
  const t = useTranslations("Product.Company.roles");
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="py-4">
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {state.status === "unavailable" ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t("unavailable.title")}</EmptyTitle>
              <EmptyDescription>
                {t("unavailable.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : state.roles.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t("empty.title")}</EmptyTitle>
              <EmptyDescription>{t("empty.description")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <ul
              aria-label={t("title")}
              className="flex flex-col gap-2 p-4 sm:hidden"
            >
              {state.roles.map((role) => (
                <li key={role.roleId}>
                  <Card size="sm">
                    <CardHeader>
                      <CardTitle>
                        <Link
                          className="hover:underline"
                          href={`/roles/${role.roleId}`}
                        >
                          {role.title}
                        </Link>
                      </CardTitle>
                      <CardDescription>
                        <Badge variant="outline">
                          {t(`status.${role.status}`)}
                        </Badge>
                      </CardDescription>
                    </CardHeader>
                  </Card>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table aria-label={t("title")} scrollRegionLabel={t("title")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("columns.role")}</TableHead>
                    <TableHead>{t("columns.status")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.roles.map((role) => (
                    <TableRow key={role.roleId}>
                      <TableCell className="font-medium">
                        <Link
                          className="hover:underline"
                          href={`/roles/${role.roleId}`}
                        >
                          {role.title}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {t(`status.${role.status}`)}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function CompanyRolesTableSkeleton() {
  const t = useTranslations("Product.Company.roles");
  return (
    <Card aria-label={t("loading")}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </CardContent>
    </Card>
  );
}
