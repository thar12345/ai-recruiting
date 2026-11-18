import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ChatLink } from "@/features/chat/components/chat-link";
import type {
  CompanyBrainContentState,
  CompanyBrainModel,
  CompanyBrainResearchState,
} from "@/features/chat/tool-result-view-model";

const contentStateKey = {
  absent: "companyBrain.contentState.absent",
  completed: "companyBrain.contentState.completed",
  empty: "companyBrain.contentState.empty",
  legacy_unverified: "companyBrain.contentState.legacyUnverified",
  partial: "companyBrain.contentState.partial",
} as const satisfies Record<CompanyBrainContentState, string>;

const contentStateVariant = {
  absent: "outline",
  completed: "success",
  empty: "outline",
  legacy_unverified: "warning",
  partial: "secondary",
} as const satisfies Record<CompanyBrainContentState, string>;

/** Research that is idle needs no caption: the Brain's own state says it all. */
const researchKey = {
  dead_lettered: "companyBrain.research.deadLettered",
  failed: "companyBrain.research.failed",
  idle: null,
  not_started: "companyBrain.research.notStarted",
  pending: "companyBrain.research.pending",
  processing: "companyBrain.research.processing",
  retrying: "companyBrain.research.retrying",
  stale: "companyBrain.research.stale",
} as const satisfies Record<CompanyBrainResearchState, string | null>;

/** A Company's Brain as what exists, in words: states and counts, never the text. */
export function CompanyBrainCard({
  model,
}: Readonly<{ model: CompanyBrainModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  const research = researchKey[model.research];
  return (
    <Card className="min-w-0 px-3" size="sm">
      <p className="type-body text-muted-foreground">
        {t("companyBrain.label")}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <ChatLink
          className="type-reading font-semibold break-words text-primary"
          href={model.company.href}
        >
          {model.company.name}
        </ChatLink>
        <Badge size="lg" variant={contentStateVariant[model.contentState]}>
          {t(contentStateKey[model.contentState])}
        </Badge>
      </div>
      <p className="type-body text-muted-foreground">
        {model.itemCount === 0
          ? t("companyBrain.noItems")
          : t("companyBrain.items", {
              count: model.itemCount,
              sections: model.sectionCount,
            })}
      </p>
      {research === null ? null : (
        <p className="type-body text-muted-foreground">{t(research)}</p>
      )}
    </Card>
  );
}
