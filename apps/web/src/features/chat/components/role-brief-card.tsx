import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ChatLink } from "@/features/chat/components/chat-link";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import type {
  RoleBriefBrainState,
  RoleBriefModel,
} from "@/features/chat/tool-result-view-model";

const brainStateKey = {
  absent: "roleBrief.brainState.absent",
  approved: "roleBrief.brainState.approved",
  changed_since_approval: "roleBrief.brainState.changedSinceApproval",
  not_approved: "roleBrief.brainState.notApproved",
} as const satisfies Record<RoleBriefBrainState, string>;

const brainStateVariant = {
  absent: "outline",
  approved: "success",
  changed_since_approval: "warning",
  not_approved: "secondary",
} as const satisfies Record<RoleBriefBrainState, string>;

const sourceKey = {
  pasted_text: "roleBrief.source.pastedText",
  uploaded_file: "roleBrief.source.uploadedFile",
  url: "roleBrief.source.url",
} as const satisfies Record<
  NonNullable<RoleBriefModel["jobDescription"]>["sourceKind"],
  string
>;

function SourceRow({
  children,
  name,
}: Readonly<{ children: React.ReactNode; name: string }>) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 type-reading">
      <span className="font-medium">{name}</span>
      {children}
    </li>
  );
}

/** A Role's context as what exists, in words: states and counts, never the text. */
export function RoleBriefCard({ model }: Readonly<{ model: RoleBriefModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  const items = (count: number) =>
    count === 0 ? t("roleBrief.noItems") : t("roleBrief.items", { count });
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <ChatLink
            className="type-reading font-semibold break-words text-primary"
            href={model.href}
          >
            {model.title}
          </ChatLink>
          <RoleStatusBadge status={model.status} />
        </div>
        <ChatLink
          className="w-fit type-body break-words text-muted-foreground"
          href={model.company.href}
        >
          {model.company.name}
        </ChatLink>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="type-body text-muted-foreground">
          {t("roleBrief.label")}
        </p>
        <ul aria-label={t("roleBrief.label")} className="flex flex-col gap-1.5">
          <SourceRow name={t("roleBrief.roleBrain")}>
            <Badge size="lg" variant={brainStateVariant[model.roleBrain.state]}>
              {t(brainStateKey[model.roleBrain.state])}
            </Badge>
            <span className="type-body text-muted-foreground">
              {items(model.roleBrain.itemCount)}
            </span>
          </SourceRow>
          <SourceRow name={t("roleBrief.companyBrain")}>
            <span className="type-body text-muted-foreground">
              {items(model.companyBrain.itemCount)}
            </span>
          </SourceRow>
          <SourceRow name={t("roleBrief.jobDescription")}>
            {model.jobDescription === null ? (
              <span className="type-body text-muted-foreground">
                {t("roleBrief.noJobDescription")}
              </span>
            ) : (
              <>
                <Badge size="lg" variant="outline">
                  {t(sourceKey[model.jobDescription.sourceKind])}
                </Badge>
                <span className="type-body text-muted-foreground">
                  {t("roleBrief.characters", {
                    count: model.jobDescription.characterCount,
                  })}
                </span>
              </>
            )}
          </SourceRow>
        </ul>
      </div>
    </Card>
  );
}
