import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { CandidateProfileData } from "./schema";

function statusTone(
  status: CandidateProfileData["mustHaves"][number]["status"],
) {
  return status === "met" ? "positive" : "outline";
}

export function CandidateProfilePart({
  data,
}: V2ChatPartProps<CandidateProfileData>) {
  const t = useTranslations("V2.Chat.parts.candidateProfile");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <V2ChatCardHeading>{data.name}</V2ChatCardHeading>
          <p className="type-v2-small text-v2-muted-foreground">
            {data.headline}
          </p>
        </div>
        <V2Tag tone={data.verdict === "strong" ? "positive" : "neutral"}>
          {t(`verdict.${data.verdict}`)}
        </V2Tag>
      </div>
      <ul aria-label={t("mustHaves")} className="flex flex-col gap-3">
        {data.mustHaves.map((item, index) => (
          <li key={`${index}-${item.label}`} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="type-v2-body font-semibold">{item.label}</span>
              <V2Tag tone={statusTone(item.status)}>
                {t(`status.${item.status}`)}
              </V2Tag>
            </div>
            <blockquote className="border-s-2 border-v2-border ps-3 type-v2-small text-v2-muted-foreground">
              {item.quote}
            </blockquote>
          </li>
        ))}
      </ul>
    </V2ChatCard>
  );
}
