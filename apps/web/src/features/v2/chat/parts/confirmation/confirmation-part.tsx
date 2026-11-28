import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatProposalControls } from "../proposal-controls";
import type { ConfirmationData } from "./schema";

export function ConfirmationPart({
  actions,
  data,
}: V2ChatPartProps<ConfirmationData>) {
  const t = useTranslations("V2.Chat.parts.confirmation");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label font-semibold text-v2-muted-foreground">
          {t("label")}
        </p>
        <V2ChatCardHeading>{data.title}</V2ChatCardHeading>
      </div>
      <ul className="flex list-disc flex-col gap-1 ps-5 type-v2-body">
        {data.changes.map((change, index) => (
          <li key={`${index}-${change}`}>{change}</li>
        ))}
      </ul>
      {data.quote === undefined ? null : (
        <blockquote className="border-s-2 border-v2-border ps-3 type-v2-small text-v2-muted-foreground">
          {data.quote}
        </blockquote>
      )}
      <V2ChatProposalControls
        actions={actions}
        proposalId={data.proposalId}
        labels={{
          cancel: t("cancel"),
          cancelled: t("cancelled"),
          confirm: t("confirm"),
          done: t("done"),
          failed: t("failed"),
          running: t("running"),
          tryAgain: t("tryAgain"),
        }}
      />
    </V2ChatCard>
  );
}
