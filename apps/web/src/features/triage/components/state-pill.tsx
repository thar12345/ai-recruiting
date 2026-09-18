"use client";

import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

import type { TriagePillTone, TriageStatePill } from "../view-model";

const pillVariant = {
  destructive: "destructive",
  info: "info",
  neutral: "secondary",
  success: "success",
  warning: "warning",
} as const satisfies Record<TriagePillTone, string>;

/** A state is always words plus a tone, never the tone alone. */
export function TriageStatePillBadge({
  className,
  pill,
}: Readonly<{ className?: string; pill: TriageStatePill }>) {
  const t = useTranslations("Product.Triage");
  let text: string;
  switch (pill.kind) {
    case "closed":
      text = t(`pills.closed.${pill.outcome}`);
      break;
    case "tagged":
      text = t("pills.tagged", { tag: t(`tagNames.inline.${pill.tag}`) });
      break;
    default:
      text = t(`pills.${pill.kind}`);
  }
  return (
    <Badge variant={pillVariant[pill.tone]} className={className}>
      {text}
    </Badge>
  );
}
