"use client";

import { useId, useState } from "react";

import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import {
  composeSubmitCardPreview,
  submitCardImages,
} from "../submit-card-preview-model";
import type {
  SubmitCardImageChecks,
  SubmitCardPreview as Card,
  SubmitTranscriptPreview,
} from "../triage-action-state";
import {
  SlackBlocks,
  SlackMessage,
  type SlackImageRole,
} from "./slack-message";
import { SubmitThreadPreview } from "./submit-thread-preview";

export type SubmitCardPreviewState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "failed" }>
  | Readonly<{
      card: Card;
      imageChecks: SubmitCardImageChecks;
      status: "loaded";
      transcript: SubmitTranscriptPreview;
    }>;

/**
 * What the client's Slack channel will receive: the card, composed by the
 * composer delivery uses from what Submit would freeze, and the thread
 * replies under it. Nothing here calls Slack. The logo choice applies to
 * this submission only.
 */
export function SubmitCardPreview({
  disabled,
  employerLogoRemoved,
  note,
  onEmployerLogoRemovedChange,
  onRetry,
  state,
}: {
  disabled: boolean;
  employerLogoRemoved: boolean;
  note: string;
  onEmployerLogoRemovedChange: (removed: boolean) => void;
  onRetry: () => void;
  state: SubmitCardPreviewState;
}) {
  const t = useTranslations("Product.Triage.submit.card");
  const headingId = useId();
  const [failedHere, setFailedHere] = useState<ReadonlySet<SlackImageRole>>(
    () => new Set(),
  );

  if (state.status === "loading") {
    return (
      <section
        aria-busy="true"
        aria-labelledby={headingId}
        className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
      >
        <h3 className="type-label text-muted-foreground" id={headingId}>
          {t("title")}
        </h3>
        <p className="sr-only">{t("loading")}</p>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-4 w-1/2" />
      </section>
    );
  }

  if (state.status === "failed") {
    return (
      <section
        aria-labelledby={headingId}
        className="flex min-w-0 flex-col gap-2"
      >
        <h3 className="type-label text-muted-foreground" id={headingId}>
          {t("title")}
        </h3>
        <Alert variant="warning">
          <AlertDescription className="flex flex-col gap-2">
            <span>{t("failed")}</span>
            <span>
              <Button
                onClick={onRetry}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("tryAgain")}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const { card } = state;
  const images = submitCardImages(
    card,
    state.imageChecks,
    employerLogoRemoved,
    failedHere,
  );
  const { blocks, noteBlocks } = composeSubmitCardPreview(
    card,
    note,
    images.sent,
  );
  const employer = card.presentation.employerName ?? "";
  const logoOffered = card.presentation.employerLogoUrl !== null;
  const noteEmpty = note.trim() === "";

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 className="type-label text-muted-foreground" id={headingId}>
        {t("title")}
      </h3>
      <SlackMessage label={t("cardLabel", { name: card.candidateName })}>
        <SlackBlocks
          blocks={blocks}
          imageAlt={(role) =>
            role === "photo"
              ? t("photoAlt", { name: card.candidateName })
              : t("logoAlt", { employer })
          }
          onImageFailed={(role) =>
            setFailedHere((current) => new Set(current).add(role))
          }
          replace={(index) =>
            noteEmpty && index >= noteBlocks[0] && index < noteBlocks[1] ? (
              index === noteBlocks[0] ? (
                <p
                  className="type-body text-muted-foreground italic"
                  key={index}
                >
                  {t("noteEmpty")}
                </p>
              ) : null
            ) : undefined
          }
        />
        <p className="type-caption text-muted-foreground">{t("buttonsNote")}</p>
      </SlackMessage>

      {images.dropped ? (
        <p className="type-caption text-warning" role="status">
          {t("imagesDropped")}
        </p>
      ) : images.unverified ? (
        <p className="type-caption text-muted-foreground">
          {t("imagesUnverified")}
        </p>
      ) : null}

      {logoOffered ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button
            disabled={disabled}
            onClick={() => onEmployerLogoRemovedChange(!employerLogoRemoved)}
            size="sm"
            type="button"
            variant="outline"
          >
            {employerLogoRemoved ? t("keepLogo") : t("removeLogo")}
          </Button>
          <p aria-live="polite" className="type-caption text-muted-foreground">
            {employerLogoRemoved ? t("logoRemoved", { employer }) : null}
          </p>
        </div>
      ) : null}

      <SubmitThreadPreview
        candidateName={card.candidateName}
        transcript={state.transcript}
      />
    </section>
  );
}
