import { useTranslations } from "next-intl";
import { Building2Icon } from "lucide-react";

import { PageHeader } from "@/components/product/page-header";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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

const companies = [
  {
    id: "warp",
    name: "Warp",
    initials: "W",
    roles: 2,
    domains: 1,
    readyInboxes: 2,
  },
  {
    id: "nimbus-health",
    name: "Nimbus Health",
    initials: "NH",
    roles: 1,
    domains: 1,
    readyInboxes: 1,
  },
] as const;

export function CompaniesScreen() {
  const t = useTranslations("Product.Companies");

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader title={t("title")} description={t("description")} />
      <div className="p-4 sm:p-6">
        <Card className="gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle>{t("table.title")}</CardTitle>
            <CardDescription>{t("preview.description")}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("table.columns.company")}</TableHead>
                  <TableHead>{t("table.columns.status")}</TableHead>
                  <TableHead className="text-right">
                    {t("table.columns.roles")}
                  </TableHead>
                  <TableHead>{t("table.columns.infrastructure")}</TableHead>
                  <TableHead>
                    <span className="sr-only">
                      {t("table.columns.actions")}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {companies.map((company) => (
                  <TableRow key={company.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar>
                          <AvatarFallback>{company.initials}</AvatarFallback>
                        </Avatar>
                        <span className="font-medium">{company.name}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="success">{t("status.active")}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {company.roles}
                    </TableCell>
                    <TableCell>
                      {t("table.infrastructure", {
                        domains: company.domains,
                        inboxes: company.readyInboxes,
                      })}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant="outline">{t("preview.label")}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function CompaniesEmptyState() {
  const t = useTranslations("Product.Companies");

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Building2Icon />
          <CardTitle>{t("empty.title")}</CardTitle>
        </div>
        <CardDescription>{t("empty.description")}</CardDescription>
      </CardHeader>
    </Card>
  );
}
