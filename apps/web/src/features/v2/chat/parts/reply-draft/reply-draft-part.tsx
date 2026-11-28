import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatProposalControls } from "../proposal-controls";
import type { ReplyDraftData } from "./schema";

export function ReplyDraftPart({
  actions,
  data,
}: V2ChatPartProps<ReplyDraftData>) {
  const t = useTranslations("V2.Chat.parts.replyDraft");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label font-semibold text-v2-muted-foreground">
          {t("label")}
        </p>
        <V2ChatCardHeading>
          {t("title", { name: data.candidateName })}
        </V2ChatCardHeading>
      </div>
      <p className="rounded-lg bg-v2-subtle p-3 type-v2-body whitespace-pre-line">
        {data.draft}
      </p>
      <V2ChatProposalControls
        actions={actions}
        proposalId={data.proposalId}
        labels={{
          cancel: t("cancel"),
          cancelled: t("cancelled"),
          confirm: t("send"),
          done: t("done"),
          failed: t("failed"),
          running: t("running"),
          tryAgain: t("tryAgain"),
        }}
      />
    </V2ChatCard>
  );
}
