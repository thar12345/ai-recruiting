"use client";

import { useTranslations } from "next-intl";
import { CircleAlertIcon, MailIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * The Sequence card still renders when its own read fails, because PRD
 * V1-SCR-10's four cards are always present and the sending half is loaded
 * separately. It says nothing about the copy it could not read: with no data,
 * "no sequence yet" and "three steps waiting for review" are equally unfounded.
 */
export function SequenceUnavailableCard() {
  const t = useTranslations("Product.Outreach.sequence");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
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

export function SequenceMissingRoleCard() {
  const t = useTranslations("Product.Outreach.sequence");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <Empty className="min-h-36 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MailIcon />
            </EmptyMedia>
            <EmptyTitle>{t("missingRoleTitle")}</EmptyTitle>
            <EmptyDescription>{t("missingRoleDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  );
}
