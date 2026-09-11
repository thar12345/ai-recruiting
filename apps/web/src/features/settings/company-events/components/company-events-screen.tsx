import Link from "next/link";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/product/page-header";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { CompanyEventsView } from "@/features/settings/company-events/company-events-data";

import { CompanyEventsImportForm } from "./company-events-import-form";
import { CompanyEventsList } from "./company-events-list";

export function CompanyEventsScreen({
  view,
}: Readonly<{ view: CompanyEventsView }>) {
  const t = useTranslations("Product.Settings.companyEvents");
  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        action={
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href="/settings"
          >
            {t("back")}
          </Link>
        }
        description={t("description")}
        title={t("title")}
      />
      <div className="grid min-w-0 grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{t("import.title")}</CardTitle>
            <CardDescription>{t("attributionNotice")}</CardDescription>
          </CardHeader>
          <CardContent>
            <CompanyEventsImportForm />
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CompanyEventsList view={view} />
        </Card>
      </div>
    </div>
  );
}
