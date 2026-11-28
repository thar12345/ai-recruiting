import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { ReviewBatchData } from "./schema";

function verdictTone(
  verdict: ReviewBatchData["candidates"][number]["verdict"],
) {
  return verdict === "strong" ? "positive" : "neutral";
}

export function ReviewBatchPart({ data }: V2ChatPartProps<ReviewBatchData>) {
  const t = useTranslations("V2.Chat.parts.reviewBatch");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      {data.candidates.length === 0 ? (
        <p className="type-v2-body text-v2-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.candidates.map((candidate) => (
            <li
              key={candidate.id}
              className="flex flex-wrap items-start justify-between gap-2 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="type-v2-body font-semibold">
                  {candidate.name}
                </span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {candidate.headline}
                </span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {t("mustHaves", {
                    met: candidate.mustHavesMet,
                    total: candidate.mustHavesTotal,
                  })}
                </span>
              </div>
              <V2Tag tone={verdictTone(candidate.verdict)}>
                {t(`verdict.${candidate.verdict}`)}
              </V2Tag>
            </li>
          ))}
        </ul>
      )}
    </V2ChatCard>
  );
}
