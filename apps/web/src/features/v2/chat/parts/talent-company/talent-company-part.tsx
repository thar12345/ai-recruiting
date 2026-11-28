import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { TalentCompanyData } from "./schema";

function strengthTone(
  strength: TalentCompanyData["signals"][number]["strength"],
) {
  return strength === "high" ? "warning" : "neutral";
}

export function TalentCompanyPart({
  data,
}: V2ChatPartProps<TalentCompanyData>) {
  const t = useTranslations("V2.Chat.parts.talentCompany");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{data.name}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {t("openness", { score: data.openness })}
        </p>
      </div>
      {data.signals.length === 0 ? (
        <p className="type-v2-body text-v2-muted-foreground">
          {t("noSignals")}
        </p>
      ) : (
        <ul aria-label={t("signals")} className="flex flex-col gap-3">
          {data.signals.map((signal, index) => (
            <li
              key={`${index}-${signal.title}`}
              className="flex flex-col items-start gap-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="type-v2-body font-semibold">
                  {signal.title}
                </span>
                <V2Tag tone={strengthTone(signal.strength)}>
                  {t(`strength.${signal.strength}`)}
                </V2Tag>
              </div>
              <span className="type-v2-small text-v2-muted-foreground">
                {t("source", { source: signal.source })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </V2ChatCard>
  );
}
