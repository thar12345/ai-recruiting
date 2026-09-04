"use client";

import { useActionState, useId } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon, PauseIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { idleCampaignReviewState } from "@/features/outreach/campaign-review-action-state";
import { pauseCampaignAction } from "@/features/outreach/campaign-review-actions";
import { ClientReviewFeedback } from "@/features/outreach/components/client-review-section";
import type { CampaignSequenceView } from "@/features/outreach/sequence-view-model";

/**
 * `screens.md` SC5. A launched campaign is read-only with one action, because
 * the copy that is going out is settled until somebody stops it.
 *
 * Pausing writes the status alone: the launched version and the attestation
 * stay where they are, so the campaign comes back from the pause carrying the
 * same signed-off version unless the CPL changes it.
 */
export function PauseCampaignForm({
  view,
}: Readonly<{ view: CampaignSequenceView }>) {
  const t = useTranslations("Product.Outreach.sequence.live");
  const feedbackId = useId();
  const [state, action, pending] = useActionState(
    pauseCampaignAction,
    idleCampaignReviewState,
  );

  if (view.campaignId === null) return null;

  return (
    <div className="flex flex-col gap-3">
      <form action={action} aria-describedby={feedbackId}>
        <input name="campaignId" type="hidden" value={view.campaignId} />
        <input
          name="lockVersion"
          type="hidden"
          value={view.campaignLockVersion ?? ""}
        />
        <input name="roleId" type="hidden" value={view.roleId} />
        <Button disabled={pending} type="submit" variant="outline">
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : (
            <PauseIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {pending ? t("pausePending") : t("pause")}
        </Button>
      </form>
      <ClientReviewFeedback id={feedbackId} state={state} />
    </div>
  );
}
