"use client";

import type { Ref } from "react";

import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  type LucideIcon,
} from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

import { triageCandidateFirstName, type TriageBanner } from "../view-model";
import { triageMutationAttribute } from "./triage-page-props";

type Tone = "info" | "success" | "warning";

const toneIcons: Record<Tone, LucideIcon> = {
  info: InfoIcon,
  success: CircleCheckIcon,
  warning: CircleAlertIcon,
};

function bannerTone(banner: TriageBanner): Tone {
  switch (banner.kind) {
    case "awaiting_content":
    case "classification_failed":
    case "reopened_after_not_interested":
    case "reply_may_have_sent":
    case "reply_not_sent":
    case "reply_outcome_unknown":
    case "stop_unconfirmed":
      return "warning";
    case "submitted":
      return "success";
    default:
      return "info";
  }
}

function BannerText({ banner }: { banner: TriageBanner }) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const closing = (facts: {
    handledAt: string | null;
    handledByDisplayName: string | null;
  }) => ({
    date:
      facts.handledAt === null
        ? null
        : format.dateTime(new Date(facts.handledAt), "dayMonth"),
    name: facts.handledByDisplayName ?? t("people.someMember"),
  });

  switch (banner.kind) {
    case "ai_label":
      return banner.rationale === null
        ? t("banners.aiLabelNoRationale", {
            label: t(`labels.${banner.label}`),
          })
        : t("banners.aiLabel", {
            label: t(`labels.${banner.label}`),
            rationale: banner.rationale,
          });
    case "classifying":
      return t("banners.classifying");
    case "awaiting_content":
      return t("banners.awaitingContent");
    case "classification_failed":
      // The catch-all reason is the one member of the set that reads as a
      // tautology in the lead-in's slot, so it gets a sentence of its own.
      return banner.reason === "could_not_finish"
        ? t("banners.failedNoReason")
        : t("banners.failed", {
            reason: t(`banners.failedReason.${banner.reason}`),
          });
    case "classification_not_enabled":
      return t("banners.notEnabled");
    case "reopened": {
      const { date, name } = closing(banner);
      const candidate = banner.candidateName ?? t("people.theCandidate");
      if (banner.outcome === "declined") {
        return date === null
          ? t("banners.reopenedDeclinedNoDate", { candidate, name })
          : t("banners.reopenedDeclined", { candidate, date, name });
      }
      return date === null
        ? t("banners.reopenedDismissedNoDate", { candidate, name })
        : t("banners.reopenedDismissed", { candidate, date, name });
    }
    case "reopened_after_not_interested": {
      const { date, name } = closing(banner);
      const candidate = banner.candidateName ?? t("people.theCandidate");
      if (banner.suppressed && banner.companyName !== null) {
        const company = banner.companyName;
        return date === null
          ? t("banners.reopenedNotInterestedSuppressedNoDate", {
              candidate,
              company,
              name,
            })
          : t("banners.reopenedNotInterestedSuppressed", {
              candidate,
              company,
              date,
              name,
            });
      }
      return date === null
        ? t("banners.reopenedNotInterestedNoDate", { candidate, name })
        : t("banners.reopenedNotInterested", { candidate, date, name });
    }
    case "submitted": {
      const { date, name } = closing(banner);
      return date === null
        ? t("banners.submittedNoDate", { name })
        : t("banners.submitted", { date, name });
    }
    case "stopping_at_provider":
      return t("banners.stopping");
    case "stop_unconfirmed":
      return t("banners.stopUnconfirmed");
    case "reply_sending":
      return t("banners.replySending");
    case "reply_may_have_sent":
      return t("banners.replyMayHaveSent");
    case "reply_not_sent":
      return t(
        banner.textKept ? "banners.replyNotSent" : "banners.replyNotSentOnly",
        {
          reason:
            banner.reason === "person_suppressed"
              ? t("banners.replyNotSentReason.person_suppressed", {
                  company: banner.companyName ?? t("people.thisCompany"),
                  first:
                    triageCandidateFirstName(banner.candidateName) ??
                    t("people.theCandidate"),
                })
              : t(`banners.replyNotSentReason.${banner.reason}`),
        },
      );
    case "reply_outcome_unknown":
      return t("banners.replyOutcomeUnknown", {
        first:
          triageCandidateFirstName(banner.candidateName) ??
          t("people.theCandidate"),
      });
    case "tagged":
      if (banner.tag === "alternate_email") {
        return banner.alternateAddress === null
          ? t("banners.taggedAlternateNoAddress")
          : t("banners.taggedAlternate", {
              address: banner.alternateAddress,
            });
      }
      return t("banners.tagged", { tag: t(`tagNames.inline.${banner.tag}`) });
    default:
      return null;
  }
}

/** TS26's View note: the note exactly as it was submitted. */
function SubmissionNote({ note }: { note: string }) {
  const t = useTranslations("Product.Triage");
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="sm" type="button" variant="outline" />}
      >
        {t("banners.viewNote")}
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverHeader>
          <PopoverTitle className="type-overlay-title">
            {t("banners.noteTitle")}
          </PopoverTitle>
        </PopoverHeader>
        <p className="type-body break-words whitespace-pre-wrap">{note}</p>
      </PopoverContent>
    </Popover>
  );
}

/** §E, TS19–TS30: at most two, in the view model's order. */
export function ThreadBanners({
  banners,
  changeTagOffered,
  changeTagRef,
  classifyAgainPending,
  onChangeTag,
  onEditKeptReply = null,
  onTryAgain,
}: {
  banners: readonly TriageBanner[];
  changeTagOffered: boolean;
  changeTagRef: Ref<HTMLButtonElement>;
  classifyAgainPending: boolean;
  onChangeTag: () => void;
  /** TS58's Edit and resend; null while no composer can open for it. */
  onEditKeptReply?: ((trigger: HTMLButtonElement) => void) | null;
  onTryAgain: () => void;
}) {
  const t = useTranslations("Product.Triage");
  if (banners.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {banners.map((banner) => {
        const tone = bannerTone(banner);
        const Icon = toneIcons[tone];
        const action =
          banner.kind === "classification_failed" && banner.tryAgainOffered ? (
            <Button
              aria-busy={classifyAgainPending || undefined}
              disabled={classifyAgainPending}
              onClick={onTryAgain}
              size="sm"
              type="button"
              variant="outline"
              {...{ [triageMutationAttribute]: "" }}
            >
              {t("banners.tryAgain")}
            </Button>
          ) : banner.kind === "reopened_after_not_interested" &&
            banner.suppressed &&
            banner.companySlug !== null ? (
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              href={`/companies/${banner.companySlug}` as Route}
            >
              {t("banners.openCompanyPage")}
            </Link>
          ) : banner.kind === "submitted" && banner.note !== null ? (
            <SubmissionNote note={banner.note} />
          ) : banner.kind === "reply_not_sent" && onEditKeptReply !== null ? (
            <Button
              onClick={(event) => onEditKeptReply(event.currentTarget)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("banners.editAndResend")}
            </Button>
          ) : banner.kind === "tagged" && changeTagOffered ? (
            <Button
              onClick={onChangeTag}
              ref={changeTagRef}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("banners.changeTag")}
            </Button>
          ) : null;
        return (
          <Alert key={banner.kind} role="status" variant={tone}>
            <Icon aria-hidden="true" />
            <AlertDescription>
              <BannerText banner={banner} />
            </AlertDescription>
            {action === null ? null : <AlertAction>{action}</AlertAction>}
          </Alert>
        );
      })}
    </div>
  );
}
