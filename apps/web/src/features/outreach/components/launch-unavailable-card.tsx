"use client";

import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * The Launch card still renders when the sending setup cannot be read, because
 * PRD V1-SCR-10's four cards are always present. It says nothing about the
 * gates it could not evaluate: with no data, "blocked" and "ready" are equally
 * unfounded, and only "blocked" is safe to imply.
 */
export function LaunchUnavailableCard() {
  const t = useTranslations("Product.Outreach.sending");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("launch.title")}</CardTitle>
        <CardDescription>{t("launch.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Alert variant="warning" role="status">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("launch.unavailableTitle")}</AlertTitle>
          <AlertDescription>
            {t("launch.unavailableDescription")}
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}
