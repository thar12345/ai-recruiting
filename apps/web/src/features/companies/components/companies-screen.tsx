import { NewCompanyDialog } from "./new-company-dialog";
import { useTranslations } from "next-intl";
import type { Route } from "next";
import Link from "next/link";
import { Building2Icon, CircleAlertIcon } from "lucide-react";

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
import type { CompaniesPageState } from "@/features/companies/companies-page-data";
import { CompanyAvatar } from "@/features/companies/components/company-avatar";

export function CompaniesScreen({ state }: { state: CompaniesPageState }) {
  const t = useTranslations("Product.Companies");

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        title={t("title")}
        description={t("description")}
        action={<NewCompanyDialog />}
      />
      <div className="p-4 sm:p-6">
        {state.status === "unavailable" ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>{t("unavailable.title")}</AlertTitle>
            <AlertDescription>{t("unavailable.description")}</AlertDescription>
          </Alert>
        ) : state.companies.length === 0 ? (
          <CompaniesEmptyState />
        ) : (
          <Card className="gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle>{t("table.title")}</CardTitle>
              <CardDescription>{t("table.description")}</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("table.columns.company")}</TableHead>
                    <TableHead>{t("table.columns.status")}</TableHead>
                    <TableHead>{t("table.columns.domain")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.companies.map((company) => (
                    <TableRow key={company.companyId}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <CompanyAvatar
                            companyId={company.companyId}
                            logoVersion={company.logoVersion}
                            name={company.name}
                            primaryDomain={company.primaryDomain}
                          />
                          <Link
                            href={`/companies/${company.slug}` as Route}
                            className="font-medium hover:underline hover:underline-offset-4"
                          >
                            {company.name}
                          </Link>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="success">{t("status.active")}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {company.primaryDomain ?? t("table.noDomain")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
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
