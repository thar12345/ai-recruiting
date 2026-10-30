"use client";

import { useId, useState, type ReactNode } from "react";

import type { SlackBlock } from "@provena/integrations/slack/compose";
import { ImageOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import {
  composeSubmitCardPreview,
  readMrkdwn,
  type MrkdwnToken,
} from "../submit-card-preview-model";
import type { SubmitCardPreview as Card } from "../triage-action-state";

export type SubmitCardPreviewState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "failed" }>
  | Readonly<{ card: Card; status: "loaded" }>;

type ImageRole = "logo" | "photo";

function Mrkdwn({ tokens }: { tokens: readonly MrkdwnToken[] }): ReactNode {
  return tokens.map((token, index) => {
    switch (token.kind) {
      case "text":
        return token.text;
      case "code":
        return (
          <code className="rounded-sm bg-muted px-1 font-mono" key={index}>
            {token.text}
          </code>
        );
      case "bold":
        return (
          <strong className="font-semibold" key={index}>
            <Mrkdwn tokens={token.children} />
          </strong>
        );
      case "italic":
        return (
          <em key={index}>
            <Mrkdwn tokens={token.children} />
          </em>
        );
      case "strike":
        return (
          <s key={index}>
            <Mrkdwn tokens={token.children} />
          </s>
        );
      case "link":
        return token.url === null ? (
          <span key={index}>{token.label}</span>
        ) : (
          <a
            className="rounded-sm text-primary underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={token.url}
            key={index}
            rel="noopener noreferrer"
            target="_blank"
          >
            {token.label}
          </a>
        );
    }
  });
}

/**
 * The exact URL Slack would be given, loaded directly. A failure keeps the
 * image's box and says so, because Slack may not show it either.
 */
function PreviewImage({
  alt,
  className,
  onFailed,
  src,
}: {
  alt: string;
  className: string;
  onFailed: () => void;
  src: string;
}) {
  const t = useTranslations("Product.Triage.submit.card");
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center border border-dashed border-border bg-muted text-muted-foreground",
          className,
        )}
        role="img"
        aria-label={t("imageFailed", { image: alt })}
      >
        <ImageOffIcon aria-hidden="true" className="size-3/5 max-h-6" />
      </span>
    );
  }
  return (
    // The preview must load the exact address Slack is given, so no
    // optimizing proxy may rewrite it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={alt}
      className={cn("shrink-0 object-cover", className)}
      decoding="async"
      onError={() => {
        setFailed(true);
        onFailed();
      }}
      referrerPolicy="no-referrer"
      src={src}
    />
  );
}

function SlackBlocks({
  blocks,
  card,
  noteBlocks,
  noteEmpty,
  onImageFailed,
}: {
  blocks: readonly SlackBlock[];
  card: Card;
  noteBlocks: readonly [number, number];
  noteEmpty: boolean;
  onImageFailed: (role: ImageRole) => void;
}) {
  const t = useTranslations("Product.Triage.submit.card");
  const employer = card.presentation.employerName ?? "";
  const imageAlt = (role: ImageRole) =>
    role === "photo"
      ? t("photoAlt", { name: card.candidateName })
      : t("logoAlt", { employer });

  return blocks.map((block, index) => {
    if (index >= noteBlocks[0] && index < noteBlocks[1] && noteEmpty) {
      return index === noteBlocks[0] ? (
        <p className="type-body text-muted-foreground italic" key={index}>
          {t("noteEmpty")}
        </p>
      ) : null;
    }
    switch (block.type) {
      case "context":
        return (
          <div
            className="flex min-w-0 flex-wrap items-center gap-1.5 type-caption text-muted-foreground"
            key={index}
          >
            {block.elements.map((element, position) =>
              element.type === "image" ? (
                <PreviewImage
                  alt={imageAlt("logo")}
                  className="size-4 rounded-sm"
                  key={element.image_url}
                  onFailed={() => onImageFailed("logo")}
                  src={element.image_url}
                />
              ) : (
                <span
                  className="min-w-0 break-words whitespace-pre-wrap"
                  key={position}
                >
                  <Mrkdwn tokens={readMrkdwn(element.text)} />
                </span>
              ),
            )}
          </div>
        );
      case "section":
        return (
          <div className="flex min-w-0 items-start gap-3" key={index}>
            <p className="min-w-0 flex-1 type-body break-words whitespace-pre-wrap">
              {block.text.type === "mrkdwn" ? (
                <Mrkdwn tokens={readMrkdwn(block.text.text)} />
              ) : (
                block.text.text
              )}
            </p>
            {block.accessory === undefined ? null : (
              <PreviewImage
                alt={imageAlt("photo")}
                className="size-16 rounded-md"
                key={block.accessory.image_url}
                onFailed={() => onImageFailed("photo")}
                src={block.accessory.image_url}
              />
            )}
          </div>
        );
      case "actions":
        return (
          <div className="flex flex-wrap gap-2" key={index}>
            {block.elements.map((button) =>
              button.style === "primary" ? (
                <Button disabled key={button.action_id} size="sm" type="button">
                  {button.text.text}
                </Button>
              ) : (
                <Button
                  disabled
                  key={button.action_id}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {button.text.text}
                </Button>
              ),
            )}
          </div>
        );
      default:
        return null;
    }
  });
}

/**
 * The card the client's Slack channel will receive, composed by the same
 * composer delivery uses from what Submit would freeze. Nothing here calls
 * Slack. The logo choice applies to this submission only.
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
  const [failedImages, setFailedImages] = useState<ReadonlySet<ImageRole>>(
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
  const { blocks, noteBlocks } = composeSubmitCardPreview(
    card,
    note,
    employerLogoRemoved,
  );
  const employer = card.presentation.employerName ?? "";
  const logoOffered = card.presentation.employerLogoUrl !== null;
  const photoFailed = failedImages.has("photo");
  const logoFailed = failedImages.has("logo") && !employerLogoRemoved;

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 className="type-label text-muted-foreground" id={headingId}>
        {t("title")}
      </h3>
      <div className="flex min-w-0 gap-3 rounded-lg border bg-card p-3 text-card-foreground">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary type-label text-primary-foreground"
        >
          {t("senderInitial")}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="type-label font-semibold">{t("sender")}</span>
            <Badge variant="secondary">{t("appBadge")}</Badge>
          </p>
          <SlackBlocks
            blocks={blocks}
            card={card}
            noteBlocks={noteBlocks}
            noteEmpty={note.trim() === ""}
            onImageFailed={(role) =>
              setFailedImages((current) => new Set(current).add(role))
            }
          />
          <p className="type-caption text-muted-foreground">
            {t("buttonsNote")}
          </p>
        </div>
      </div>

      {photoFailed || logoFailed ? (
        <ul className="flex flex-col gap-1 type-caption text-warning">
          {photoFailed ? <li>{t("photoFailed")}</li> : null}
          {logoFailed ? <li>{t("logoFailed", { employer })}</li> : null}
        </ul>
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
    </section>
  );
}
