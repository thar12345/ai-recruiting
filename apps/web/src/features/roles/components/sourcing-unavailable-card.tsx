"use client";

import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * The tab's read failed. It says nothing about a strategy it could not read:
 * with no data, an empty state and a populated one are equally unfounded.
 */
export function SourcingUnavailableCard() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("chat.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailableTitle")}</AlertTitle>
          <AlertDescription>{t("unavailableDescription")}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}
