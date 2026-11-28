import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2Card } from "../../kit/v2-card";
import { V2Tag } from "../../kit/v2-tag";
import type { SampleReplyLabel } from "../../sample-data/triage";
import { effectiveLabel, type TriageItem } from "../triage-model";
import type { TriageView } from "../triage-search-params";
import { useTriageFormat } from "./use-triage-format";

const labelTone = {
  interested: "positive",
  notInterested: "neutral",
  other: "outline",
} as const satisfies Record<SampleReplyLabel, string>;

function TriageReplyRow({
  item,
  labels,
  onSelect,
  selected,
}: Readonly<{
  item: TriageItem;
  labels: Readonly<Record<string, SampleReplyLabel>>;
  onSelect: (id: string) => void;
  selected: boolean;
}>) {
  const t = useTranslations("V2.Triage");
  const format = useTriageFormat();
  const label = effectiveLabel(item, labels);

  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(item.id)}
        className={cn(
          "flex min-h-11 w-full min-w-0 cursor-pointer flex-col gap-1 border-l-4 px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent",
          selected
            ? "border-v2-accent bg-v2-subtle"
            : "border-transparent hover:bg-v2-subtle",
        )}
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">{item.candidate.name}</span>
          <span className="type-v2-small whitespace-nowrap text-v2-muted-foreground">
            {format.listTime(item.listTime)}
          </span>
        </span>
        <span className="type-v2-small text-v2-muted-foreground">
          {format.roleLine(item.roleId)}
        </span>
        <span className="flex items-start gap-2">
          <V2Tag tone={labelTone[label]} className="shrink-0">
            {t(`labels.${label}`)}
          </V2Tag>
          <span className="line-clamp-2 min-w-0 type-v2-small break-words text-v2-track-foreground">
            {item.reply}
          </span>
        </span>
        <span className="type-v2-label text-v2-muted-foreground">
          {item.held !== null
            ? t("list.heldFooter", {
                facts: item.held.missingFacts.join(", "),
              })
            : item.answer?.by === "ai"
              ? t("list.answeredByAi", {
                  outcome: t(`list.outcome.${item.answer.outcome}`),
                })
              : t("list.answeredByYou")}
        </span>
      </button>
    </li>
  );
}

export function TriageReplyList({
  items,
  labels,
  onSelect,
  selectedId,
  view,
}: Readonly<{
  items: readonly TriageItem[];
  labels: Readonly<Record<string, SampleReplyLabel>>;
  onSelect: (id: string) => void;
  selectedId: string | null;
  view: TriageView;
}>) {
  const t = useTranslations("V2.Triage");

  return (
    <V2Card className="min-w-0 overflow-hidden xl:col-span-2">
      <ul
        aria-label={
          view === "held" ? t("list.heldLabel") : t("list.answeredLabel")
        }
        className="divide-y divide-v2-border"
      >
        {items.map((item) => (
          <TriageReplyRow
            key={item.id}
            item={item}
            labels={labels}
            selected={item.id === selectedId}
            onSelect={onSelect}
          />
        ))}
      </ul>
    </V2Card>
  );
}
