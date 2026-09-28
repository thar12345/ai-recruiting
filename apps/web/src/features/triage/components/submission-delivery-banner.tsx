"use client";

import { useState, useTransition } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon, CircleCheckIcon, InfoIcon } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import {
  retrySubmissionDeliveryAction,
  withdrawSubmissionAction,
} from "../submission-delivery-actions";
import type {
  SubmissionDeliveryActionState,
  SubmissionDeliveryState,
} from "../submission-delivery-state";
import { triageMutationAttribute } from "./triage-page-props";
import { useTriageRefresher } from "./triage-refresher";

type Translate = ReturnType<typeof useTranslations<"Product.Triage.client">>;

export function submissionDeliveryReason(
  code: string | null,
  t: Translate,
): string {
  switch (code) {
    case "bot_removed":
    case "not_in_channel":
    case "channel_not_found":
      return t("reasons.botRemoved");
    case "archived":
    case "is_archived":
      return t("reasons.archived");
    case "client_disconnected":
      return t("reasons.clientDisconnected");
    case "token_invalid":
    case "invalid_auth":
    case "token_revoked":
      return t("reasons.tokenInvalid");
    case "no_channel":
    case "pending":
      return t("reasons.noChannel");
    case "gate_off":
      return t("reasons.notConfigured");
    case "channel_retired":
      return t("reasons.channelRetired");
    case "connection_unhealthy":
      return t("reasons.connectionUnhealthy");
    default:
      return t("reasons.unavailable");
  }
}

export function SubmissionDeliveryBanner({
  state,
  generatedAt,
  submittedByName,
  candidateName,
}: Readonly<{
  state: SubmissionDeliveryState | undefined;
  generatedAt: string;
  submittedByName: string | null;
  candidateName: string | null;
}>) {
  const t = useTranslations("Product.Triage.client");
  const people = useTranslations("Product.Triage.people");
  const common = useTranslations("Product.Common");
  const format = useFormatter();
  const { refreshNow } = useTriageRefresher();
  const [open, setOpen] = useState(false);
  const [pending, startMutation] = useTransition();
  const [feedback, setFeedback] =
    useState<SubmissionDeliveryActionState | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  if (
    state === undefined ||
    state.status === "disabled" ||
    (state.status === "ready" && state.delivery === null)
  )
    return null;
  if (state.status === "unavailable")
    return (
      <Alert variant="warning" role="status">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t("unavailable")}</AlertDescription>
      </Alert>
    );
  if (state.status !== "ready" || state.delivery === null) return null;
  const delivery = state.delivery;
  const date = (value: string) => format.dateTime(new Date(value), "dayMonth");
  const member = submittedByName;
  const submitted =
    member === null
      ? t("submittedNoMember", { date: date(delivery.postRequestedAt) })
      : t("submitted", { member, date: date(delivery.postRequestedAt) });
  const company = delivery.companyName;
  const held =
    delivery.status === "awaiting_delivery" &&
    (delivery.holdReason !== null || delivery.channelStatus !== "connected");
  const failed = delivery.status === "post_failed";
  const posted = delivery.status === "pending" && delivery.postedAt !== null;
  const withdrawn = delivery.status === "withdrawn";
  const withdrawable =
    delivery.status === "awaiting_delivery" ||
    delivery.status === "posting" ||
    delivery.status === "pending";
  const posting =
    delivery.status === "posting" ||
    (delivery.status === "awaiting_delivery" && !held);
  if (!held && !failed && !posted && !withdrawn && !posting) return null;
  const candidate = candidateName ?? people("theCandidate");

  function run(kind: "retry" | "withdraw") {
    startMutation(async () => {
      let result: SubmissionDeliveryActionState;
      try {
        result =
          kind === "withdraw"
            ? await withdrawSubmissionAction({
                submissionId: delivery.submissionId,
                expectedLockVersion: delivery.lockVersion,
                idempotencyKey: key,
              })
            : await retrySubmissionDeliveryAction({
                submissionId: delivery.submissionId,
                idempotencyKey: key,
              });
      } catch {
        result = { status: "error", code: "unavailable" };
      }
      setFeedback(result);
      if (result.status === "success") {
        setKey(crypto.randomUUID());
        setOpen(false);
        refreshNow();
      }
    });
  }

  const error =
    feedback === null || feedback.status === "success"
      ? null
      : feedback.status === "conflict"
        ? t("conflict")
        : feedback.code === "channel_unhealthy"
          ? t("retryUnhealthy", {
              reason: submissionDeliveryReason(feedback.reason ?? null, t),
            })
          : t(`errors.${feedback.code}`);
  const reloadNeeded =
    feedback?.status === "conflict" ||
    (feedback?.status === "error" &&
      ["not_pending", "not_failed", "not_found"].includes(feedback.code));
  function reload() {
    setKey(crypto.randomUUID());
    setFeedback(null);
    setOpen(false);
    refreshNow();
  }
  const tone = failed ? "warning" : posted ? "success" : "info";
  const Icon = failed ? CircleAlertIcon : posted ? CircleCheckIcon : InfoIcon;
  let line: string;
  if (withdrawn) {
    line =
      delivery.withdrawnAt === null
        ? t("withdrawnNoDate")
        : delivery.withdrawnByName === null
          ? t("withdrawnNoMember", { date: date(delivery.withdrawnAt) })
          : t("withdrawn", {
              member: delivery.withdrawnByName,
              date: date(delivery.withdrawnAt),
            });
  } else if (posted && delivery.postedAt !== null) {
    const days = Math.max(
      0,
      Math.floor(
        (Date.parse(generatedAt) - Date.parse(delivery.postedAt)) / 86_400_000,
      ),
    );
    line = t("withClient", {
      company,
      date: date(delivery.postedAt),
      count: days,
    });
  } else if (failed)
    line = t("failed", {
      submitted,
      reason: submissionDeliveryReason(
        delivery.errorCode ?? delivery.channelHealthReason,
        t,
      ),
    });
  else if (held && delivery.holdReason === "gate_off")
    line = t("gateOff", { submitted });
  else if (held) line = t("held", { submitted, company });
  else line = t("posting", { submitted });

  return (
    <div className="space-y-2" data-submission-delivery={delivery.status}>
      <Alert role="status" variant={tone}>
        <Icon aria-hidden="true" />
        <AlertDescription>
          <p>{line}</p>
          {held && delivery.channelHealthReason !== null ? (
            <p>{submissionDeliveryReason(delivery.channelHealthReason, t)}</p>
          ) : null}
          {posted && delivery.cardUrl !== null ? (
            <a
              className="underline underline-offset-2"
              href={delivery.cardUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t("openCard")}
            </a>
          ) : null}
        </AlertDescription>
        {withdrawable || failed ? (
          <AlertAction className="flex flex-wrap gap-2">
            {held || failed ? (
              <Link
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={`/companies/${delivery.companySlug}` as Route}
              >
                {t("openCompany")}
              </Link>
            ) : null}
            {failed ? (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                aria-busy={pending}
                {...{ [triageMutationAttribute]: "" }}
                onClick={() => run("retry")}
              >
                {t("retry")}
              </Button>
            ) : null}
            {withdrawable ? (
              <Dialog
                open={open}
                onOpenChange={(next) => {
                  if (!pending) {
                    setOpen(next);
                    if (next) {
                      setKey(crypto.randomUUID());
                      setFeedback(null);
                    }
                  }
                }}
              >
                <DialogTrigger render={<Button size="sm" variant="outline" />}>
                  {t("withdraw")}
                </DialogTrigger>
                <DialogContent showCloseButton={false}>
                  <DialogHeader>
                    <DialogTitle>
                      {posted
                        ? t("withdrawTitle", { candidate })
                        : t("withdrawBeforePostingTitle", { candidate })}
                    </DialogTitle>
                    <DialogDescription>
                      {posted
                        ? t("withdrawDescription", { candidate })
                        : t("withdrawBeforePostingDescription", { candidate })}
                    </DialogDescription>
                  </DialogHeader>
                  {error === null ? null : (
                    <p className="type-body text-destructive" role="alert">
                      {error}
                    </p>
                  )}
                  <DialogFooter>
                    <DialogClose
                      render={<Button variant="outline" disabled={pending} />}
                    >
                      {common("cancel")}
                    </DialogClose>
                    {reloadNeeded ? (
                      <Button onClick={reload}>{t("reload")}</Button>
                    ) : (
                      <Button
                        disabled={pending}
                        aria-busy={pending}
                        {...{ [triageMutationAttribute]: "" }}
                        onClick={() => run("withdraw")}
                      >
                        {t("withdraw")}
                      </Button>
                    )}
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            ) : null}
          </AlertAction>
        ) : null}
      </Alert>
      {posted &&
      delivery.transcriptPostedAt === null &&
      delivery.postedAt !== null ? (
        <Alert variant="info" role="status">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>
            {t("transcriptPending", { company, date: date(delivery.postedAt) })}
          </AlertDescription>
        </Alert>
      ) : null}
      {!open && error !== null ? (
        <p className="type-body text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {!open && reloadNeeded ? (
        <Button size="sm" variant="outline" onClick={reload}>
          {t("reload")}
        </Button>
      ) : null}
    </div>
  );
}
