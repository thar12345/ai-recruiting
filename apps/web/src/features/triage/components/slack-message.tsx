"use client";

import type { ReactNode } from "react";

import type { SlackBlock } from "@provena/integrations/slack/compose";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { readMrkdwn, type MrkdwnToken } from "../submit-card-preview-model";

export type SlackImageRole = "logo" | "photo";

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
          <strong className="font-bold" key={index}>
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
            className="rounded-sm text-primary hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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
 * The exact URL Slack would be given, loaded directly. An image that does
 * not load here reports it, and the caller draws the card Slack would get.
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
  return (
    // The preview must load the exact address Slack is given, so no
    // optimizing proxy may rewrite it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={alt}
      className={cn("shrink-0 object-cover", className)}
      decoding="async"
      onError={onFailed}
      referrerPolicy="no-referrer"
      src={src}
    />
  );
}

function SlackText({ text }: { text: string }) {
  return <Mrkdwn tokens={readMrkdwn(text)} />;
}

/**
 * Block Kit drawn the way Slack lays it out: a context row of small muted
 * text and 20px images, sections with an optional photo on the right,
 * dividers, plain and literal text drawn as inert text, and buttons drawn
 * disabled. Only the block types the composers write are drawn.
 */
export function SlackBlocks({
  blocks,
  imageAlt,
  onImageFailed,
  replace,
}: {
  blocks: readonly SlackBlock[];
  imageAlt: (role: SlackImageRole) => string;
  onImageFailed?: (role: SlackImageRole) => void;
  /** Draws something else in place of a block, such as a note placeholder. */
  replace?: (index: number) => ReactNode | undefined;
}) {
  return blocks.map((block, index) => {
    const replacement = replace?.(index);
    if (replacement !== undefined) return replacement;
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
                  className="size-5 rounded-sm"
                  key={element.image_url}
                  onFailed={() => onImageFailed?.("logo")}
                  src={element.image_url}
                />
              ) : (
                <span
                  className="min-w-0 break-words whitespace-pre-wrap"
                  key={position}
                >
                  <SlackText text={element.text} />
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
                <SlackText text={block.text.text} />
              ) : (
                block.text.text
              )}
            </p>
            {block.accessory === undefined ? null : (
              <PreviewImage
                alt={imageAlt("photo")}
                className="size-18 rounded-lg"
                key={block.accessory.image_url}
                onFailed={() => onImageFailed?.("photo")}
                src={block.accessory.image_url}
              />
            )}
          </div>
        );
      case "rich_text":
        return (
          <p
            className="min-w-0 type-body break-words whitespace-pre-wrap"
            key={index}
          >
            {block.elements
              .flatMap((section) => section.elements)
              .map((element) => element.text)
              .join("")}
          </p>
        );
      case "divider":
        return <hr className="border-border" key={index} />;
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
      case "input":
        return null;
    }
  });
}

/** One Slack message from the Provena app: avatar, name and APP badge. */
export function SlackMessage({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  const t = useTranslations("Product.Triage.submit.card");
  return (
    <article
      aria-label={label}
      className="flex min-w-0 gap-2 rounded-lg border bg-card p-3 text-card-foreground"
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary type-label text-primary-foreground"
      >
        {t("senderInitial")}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="type-label font-bold">{t("sender")}</span>
          <Badge variant="secondary">{t("appBadge")}</Badge>
        </p>
        {children}
      </div>
    </article>
  );
}
