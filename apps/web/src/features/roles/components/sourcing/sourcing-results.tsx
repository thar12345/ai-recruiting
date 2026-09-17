import { useTranslations } from "next-intl";
import { UsersIcon } from "lucide-react";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * The candidates table, rendered as its honest empty state: no run exists
 * until F6, so there is nothing to show and nothing sampled to show instead.
 */
export function SourcingResults() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("results.title")}</h2>
        </CardTitle>
      </CardHeader>
      <Empty className="min-h-36 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UsersIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("results.emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("results.emptyDescription")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Card>
  );
}
