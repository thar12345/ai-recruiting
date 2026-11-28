"use client";

import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { ReviewBatchData } from "./schema";

type Candidate = ReviewBatchData["candidates"][number];

function verdictTone(verdict: Candidate["verdict"]) {
  switch (verdict) {
    case "strong":
      return "strong";
    case "maybe":
      return "positive";
    case "secondLook":
      return "neutral";
  }
}

/**
 * One candidate and the checkbox that selects them. The name is the checkbox's
 * label and stretches over the row, so the whole row is the click target.
 */
export function ReviewBatchRow({
  candidate,
  checked,
  idPrefix,
  onCheckedChange,
}: Readonly<{
  candidate: Candidate;
  /** Unique to the part, so two batches in one chat never share an id. */
  idPrefix: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}>) {
  const t = useTranslations("V2.Chat.parts.reviewBatch");
  const id = `${idPrefix}-${candidate.id}`;
  const headlineId = `${id}-headline`;
  const metaId = `${id}-meta`;
  const counts = {
    met: candidate.mustHavesMet,
    total: candidate.mustHavesTotal,
  };

  return (
    <li
      data-selected={checked ? "" : undefined}
      className="relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-t border-v2-border px-2 py-3 first:border-t-0 data-[selected]:bg-v2-subtle sm:grid-cols-[auto_minmax(0,1fr)_auto]"
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-describedby={`${headlineId} ${metaId}`}
        onChange={(event) => onCheckedChange(event.target.checked)}
        className="mt-0.5 size-5 shrink-0 cursor-pointer accent-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <label
          htmlFor={id}
          className="cursor-pointer type-v2-body font-semibold break-words after:absolute after:inset-0"
        >
          {candidate.name}
        </label>
        <span
          id={headlineId}
          className="type-v2-small break-words text-v2-muted-foreground"
        >
          {candidate.headline}
        </span>
      </div>
      <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-2 sm:col-start-3 sm:row-start-1">
        <span id={metaId} className="type-v2-small text-v2-muted-foreground">
          <span aria-hidden="true">{t("mustHaves", counts)}</span>
          <span className="sr-only">{t("mustHavesLong", counts)}</span>
        </span>
        <V2Tag tone={verdictTone(candidate.verdict)}>
          {t(`verdict.${candidate.verdict}`)}
        </V2Tag>
      </div>
    </li>
  );
}
