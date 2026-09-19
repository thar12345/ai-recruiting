"use client";

import { useActionState, useId } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon, PauseIcon, PlayIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { idleCampaignReviewState } from "@/features/outreach/campaign-review-action-state";
import {
  pauseCampaignAction,
  resumeCampaignAction,
} from "@/features/outreach/campaign-review-actions";
import { ClientReviewFeedback } from "@/features/outreach/components/client-review-section";
import type { CampaignControlTarget } from "@/features/outreach/sequence-view-model";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability";

/**
 * `screens.md` SC5 and decision M1. A launched campaign is read-only with one
 * action, because the copy that is going out is settled until somebody stops
 * it; a paused one has the one action that starts it again. Both live on the
 * Launch card, and Pause also stays on the Sequence card as a shortcut.
 *
 * Pausing writes the status alone: the launched version and the attestation
 * stay where they are, so the campaign comes back from the pause carrying the
 * same signed-off version unless the CPL changes it. Resuming here carries no
 * save and no tick, so it succeeds only when the reviewed pointer already names
 * the current version; otherwise the command refuses it and the refusal names
 * the Sequence card's "Save, mark reviewed & resume".
 */

export function PauseCampaignForm({
  control,
  runtimeAvailable = campaignReleaseRuntimeAvailable,
}: Readonly<{ control: CampaignControlTarget; runtimeAvailable?: boolean }>) {
  const t = useTranslations("Product.Outreach.sequence.live");
  const tControls = useTranslations("Product.Outreach.sending.launch");
  const feedbackId = useId();
  const noteId = useId();
  const [state, action, pending] = useActionState(
    pauseCampaignAction,
    idleCampaignReviewState,
  );

  return (
    <div className="flex flex-col gap-3">
      <form
        action={action}
        aria-describedby={feedbackId}
        aria-busy={pending}
        data-outreach-mutation
      >
        <input name="campaignId" type="hidden" value={control.campaignId} />
        <input name="lockVersion" type="hidden" value={control.lockVersion} />
        <input name="roleId" type="hidden" value={control.roleId} />
        <Button
          {...(runtimeAvailable ? {} : { "aria-describedby": noteId })}
          disabled={pending}
          type="submit"
          variant="outline"
        >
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
      {/* Pause stays actionable without the release runtime, so its one caveat —
          that sending may continue until the runtime confirms — has to reach a
          screen reader at the control, not only as text further down the page. */}
      {!runtimeAvailable ? (
        <p className="text-xs text-muted-foreground" id={noteId}>
          {tControls("pauseRuntimeUnavailable")}
        </p>
      ) : null}
      <ClientReviewFeedback id={feedbackId} state={state} />
    </div>
  );
}

export function ResumeCampaignForm({
  control,
  runtimeAvailable = campaignReleaseRuntimeAvailable,
}: Readonly<{ control: CampaignControlTarget; runtimeAvailable?: boolean }>) {
  const t = useTranslations("Product.Outreach.sending.launch.resume");
  const tControls = useTranslations("Product.Outreach.sending.launch");
  const feedbackId = useId();
  const noteId = useId();
  const [state, action, pending] = useActionState(
    resumeCampaignAction,
    idleCampaignReviewState,
  );
  const versionId = control.versionId;

  return (
    <div className="flex flex-col gap-3">
      <form
        action={action}
        aria-describedby={feedbackId}
        aria-busy={pending}
        data-outreach-mutation
      >
        <input name="campaignId" type="hidden" value={control.campaignId} />
        <input name="clientReviewed" type="hidden" value="false" />
        <input name="lockVersion" type="hidden" value={control.lockVersion} />
        <input name="roleId" type="hidden" value={control.roleId} />
        <input name="versionId" type="hidden" value={versionId ?? ""} />
        <Button
          {...(versionId === null ? { "aria-describedby": noteId } : {})}
          disabled={pending || versionId === null || !runtimeAvailable}
          type="submit"
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : (
            <PlayIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {pending ? t("pending") : t("action")}
        </Button>
      </form>
      {!runtimeAvailable ? (
        <p className="text-xs text-muted-foreground">
          {tControls("controlsRuntimeUnavailable")}
        </p>
      ) : null}
      {/* Resuming fences on the version it read. Without one the command would
          be refused, so the button says so in words rather than by being dim. */}
      {versionId === null ? (
        <p className="text-xs text-muted-foreground" id={noteId}>
          {t("unavailableVersion")}
        </p>
      ) : null}
      <ClientReviewFeedback id={feedbackId} state={state} />
    </div>
  );
}
