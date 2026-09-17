"use client";

import type { Ref } from "react";

import { useFormatter, useTranslations } from "next-intl";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  type LucideIcon,
} from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import type { TriageBanner } from "../view-model";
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
      return t("banners.failed", {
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
      // Open Company page waits for the Company slug on the thread read.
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

/** §E, TS19–TS30: at most two, in the view model's order. */
export function ThreadBanners({
  banners,
  changeTagOffered,
  changeTagRef,
  classifyAgainPending,
  onChangeTag,
  onTryAgain,
}: {
  banners: readonly TriageBanner[];
  changeTagOffered: boolean;
  changeTagRef: Ref<HTMLButtonElement>;
  classifyAgainPending: boolean;
  onChangeTag: () => void;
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
