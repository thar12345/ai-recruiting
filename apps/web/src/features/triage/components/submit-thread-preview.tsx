"use client";

import { useId, useState } from "react";

import { useTranslations } from "next-intl";

import { composeSubmitThreadPreview } from "../submit-card-preview-model";
import type { SubmitTranscriptPreview } from "../triage-action-state";
import { SlackBlocks, SlackMessage } from "./slack-message";

/**
 * The email thread Provena posts as replies under the card, composed by the
 * delivery composer for the formatter version Submit would freeze. Each
 * chunk Slack would receive is its own reply. Bodies are drawn as inert
 * text exactly as that formatter passes them on.
 */
export function SubmitThreadPreview({
  candidateName,
  transcript,
}: {
  candidateName: string;
  transcript: SubmitTranscriptPreview;
}) {
  const t = useTranslations("Product.Triage.submit.card");
  const headingId = useId();
  // The thread is dated as of the day it would be posted: today.
  const [asOf] = useState(() => new Date().toISOString());
  const replies = composeSubmitThreadPreview(transcript, candidateName, asOf);

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-2 border-l-2 border-border pl-3"
    >
      <h4 className="type-caption text-muted-foreground" id={headingId}>
        {t("threadTitle", { count: replies.length })}
      </h4>
      <ol className="flex min-w-0 flex-col gap-2">
        {replies.map((reply, index) => (
          <li className="min-w-0" key={index}>
            <SlackMessage
              label={t("threadReplyLabel", {
                count: replies.length,
                number: index + 1,
              })}
            >
              {reply.blocks.length === 0 ? (
                <p className="type-body break-words whitespace-pre-wrap">
                  {reply.text}
                </p>
              ) : (
                <SlackBlocks
                  blocks={reply.blocks}
                  imageAlt={() => candidateName}
                />
              )}
            </SlackMessage>
          </li>
        ))}
      </ol>
    </section>
  );
}
