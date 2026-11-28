import { useState } from "react";
import { useTranslations } from "next-intl";

import { V2Segmented } from "../../../kit/v2-segmented";
import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { OutreachSequenceData } from "./schema";
import { OutreachSequenceStepPanel } from "./step-panel";

export function OutreachSequencePart({
  actions,
  data,
}: V2ChatPartProps<OutreachSequenceData>) {
  const t = useTranslations("V2.Chat.parts.outreachSequence");
  const [selected, setSelected] = useState(0);
  const approved =
    data.status === "approved" ||
    actions.confirmationState(data.proposalId).status === "done";
  const step = data.steps[selected] ?? data.steps[0];

  return (
    <V2ChatCard>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5 break-words">
          <p className="type-v2-label font-semibold text-v2-muted-foreground">
            {t("label")}
          </p>
          <V2ChatCardHeading>
            {t("title", {
              role: v2ChatRoleLabel(data.roleId),
              version: data.version,
            })}
          </V2ChatCardHeading>
        </div>
        <V2Tag tone={approved ? "positive" : "warning"}>
          {approved ? t("status.approved") : t("status.awaitingApproval")}
        </V2Tag>
      </div>
      <V2Segmented
        label={t("steps")}
        value={String(selected)}
        onValueChange={(value) => setSelected(Number(value))}
        options={data.steps.map((_, index) => ({
          label: t("step", { step: index + 1 }),
          value: String(index),
        }))}
      />
      {step === undefined ? null : (
        <OutreachSequenceStepPanel
          body={step.body}
          delayDays={step.delayDays}
          index={selected}
          subject={step.subject}
        />
      )}
    </V2ChatCard>
  );
}
