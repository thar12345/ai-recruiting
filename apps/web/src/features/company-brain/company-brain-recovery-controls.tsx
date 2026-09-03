"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { idleCompanyBrainRecoveryActionState } from "@/features/company-brain/company-brain-action-state";
import {
  retryCompanyBrainGenerationAction,
  requestCompanyBrainRefreshAction,
  startCompanyBrainGenerationAction,
} from "@/features/company-brain/company-brain-actions";

type CompanyBrainRecoveryControlsProps = Readonly<{
  companyId: string;
  companySlug: string;
}> &
  (
    | Readonly<{ kind: "start" }>
    | Readonly<{
        expectedLockVersion: number;
        expectedTerminalJobId: string;
        kind: "retry";
      }>
    | Readonly<{
        expectedCurrentVersionId: string;
        expectedLockVersion: number;
        expectedTerminalRefreshJobId: string | null;
        kind: "refresh";
      }>
  );

export function CompanyBrainRecoveryControls(
  props: CompanyBrainRecoveryControlsProps,
) {
  const t = useTranslations("Product.Company.brain.research.actions");
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(
    props.kind === "start"
      ? startCompanyBrainGenerationAction
      : props.kind === "retry"
        ? retryCompanyBrainGenerationAction
        : requestCompanyBrainRefreshAction,
    idleCompanyBrainRecoveryActionState,
  );

  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <input name="companyId" type="hidden" value={props.companyId} />
      <input name="companySlug" type="hidden" value={props.companySlug} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      {props.kind === "retry" ? (
        <>
          <input
            name="expectedLockVersion"
            type="hidden"
            value={props.expectedLockVersion}
          />
          <input
            name="expectedTerminalJobId"
            type="hidden"
            value={props.expectedTerminalJobId}
          />
        </>
      ) : null}
      {props.kind === "refresh" ? (
        <>
          <input
            name="expectedCurrentVersionId"
            type="hidden"
            value={props.expectedCurrentVersionId}
          />
          <input
            name="expectedLockVersion"
            type="hidden"
            value={props.expectedLockVersion}
          />
          <input
            name="expectedTerminalRefreshJobId"
            type="hidden"
            value={props.expectedTerminalRefreshJobId ?? ""}
          />
        </>
      ) : null}
      <Button disabled={pending} type="submit">
        {pending
          ? t("pending")
          : props.kind === "start"
            ? t("start")
            : props.kind === "retry"
              ? t("retry")
              : props.expectedTerminalRefreshJobId === null
                ? t("refresh")
                : t("retryRefresh")}
      </Button>
      <p aria-live="polite" className="type-caption text-muted-foreground">
        {state.status === "success"
          ? t("success")
          : state.status === "error"
            ? t(`errors.${state.code}`)
            : null}
      </p>
    </form>
  );
}
