"use client";

import { ChevronDownIcon, CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  AutonomousSourcingPolicyGroupView,
  AutonomousSourcingPolicyState,
  AutonomousSourcingPolicyValueView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-policy-state";

function PolicyValue({
  value,
}: Readonly<{ value: AutonomousSourcingPolicyValueView }>) {
  const t = useTranslations("Product.AutonomousSourcing.settings.values");

  if (value.kind === "date") return t(value.kind, { value: value.value });
  return "value" in value
    ? t(value.kind, { value: value.value })
    : t(value.kind);
}

function PolicyGroup({
  group,
}: Readonly<{ group: AutonomousSourcingPolicyGroupView }>) {
  const t = useTranslations("Product.AutonomousSourcing.settings");
  const [open, setOpen] = useState(false);

  return (
    <Collapsible onOpenChange={setOpen} open={open}>
      <h3>
        <CollapsibleTrigger
          render={
            <Button
              className="h-auto w-full justify-between gap-3 px-3 py-2.5 text-left whitespace-normal"
              variant="ghost"
            />
          }
        >
          <span className="type-card-title">
            {t(`groups.${group.group}.title`)}
          </span>
          <span className="flex shrink-0 items-center gap-2 font-normal text-muted-foreground">
            <span className="type-caption">
              {t("groupCount", { count: group.rows.length })}
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className={open ? "rotate-180" : undefined}
            />
          </span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent className="px-3 pb-3">
        <p className="type-body text-muted-foreground">
          {t(`groups.${group.group}.description`)}
        </p>
        <dl className="divide-y">
          {group.rows.map((row) => (
            <div
              className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
              key={row.id}
            >
              <dt className="type-body">{t(`items.${row.id}`)}</dt>
              <dd className="flex flex-col gap-0.5 sm:items-end sm:text-right">
                <span className="type-body font-medium">
                  <PolicyValue value={row.value} />
                </span>
                <span className="type-caption text-muted-foreground">
                  {t(`appliesAt.${row.appliesAt}`)}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The settings in force, read-only: the version and the UTC day it was written, the operator's
 * reason (the seeded version is "Default settings" and has none), and every value in its group,
 * each with when a change to it takes effect, and the time zone the weeks of the weekly approval
 * target are counted in. A failed read says so; it never shows empty or default values. Nothing here is a control but the groups' disclosure buttons.
 */
export function AutonomousSourcingPolicyPanel({
  state,
}: Readonly<{ state: AutonomousSourcingPolicyState }>) {
  const t = useTranslations("Product.AutonomousSourcing.settings");
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card>
        <CardHeader>
          <h2 className="type-section-title" id={headingId}>
            {t("title")}
          </h2>
          {state.status === "ready" ? (
            <>
              <p className="type-body font-medium">
                {state.view.isDefault
                  ? t("defaultVersion")
                  : t("version", {
                      date: new Date(state.view.changedAt),
                      version: state.view.versionNumber,
                    })}
              </p>
              {state.view.reason === null ? null : (
                <p className="type-body break-words whitespace-pre-line text-muted-foreground">
                  {t("reason", { reason: state.view.reason })}
                </p>
              )}
              <p className="type-body text-muted-foreground">
                {t("description")}
              </p>
              <p className="type-body text-muted-foreground">
                {t("week", { timeZone: state.view.weekTimeZone })}
              </p>
            </>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-1">
          {state.status === "ready" ? (
            <div className="flex flex-col divide-y rounded-lg border">
              {state.view.groups.map((group) => (
                <PolicyGroup group={group} key={group.group} />
              ))}
            </div>
          ) : (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{t("unavailable.title")}</AlertTitle>
              <AlertDescription>
                {t("unavailable.description")}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
