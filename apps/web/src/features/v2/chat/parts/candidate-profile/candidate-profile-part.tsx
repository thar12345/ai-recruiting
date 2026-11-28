"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useId } from "react";
import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { ContactChips } from "./contact-chips";
import { DecisionControls } from "./decision-controls";
import { MustHaveList } from "./must-have-list";
import type { CandidateProfileData } from "./schema";

const verdictTone = {
  strong: "strong",
  maybe: "positive",
  secondLook: "neutral",
} as const satisfies Record<
  CandidateProfileData["verdict"],
  "strong" | "positive" | "neutral"
>;

export function CandidateProfilePart({
  actions,
  data,
}: V2ChatPartProps<CandidateProfileData>) {
  const t = useTranslations("V2.Chat.parts.candidateProfile");
  const id = useId();
  const { decision } = data;

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <V2ChatCardHeading>{data.name}</V2ChatCardHeading>
          <p className="type-v2-body break-words">{data.headline}</p>
          <p className="type-v2-small text-v2-muted-foreground">
            {t("meta", {
              location: data.location,
              persona: data.personaCompany,
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <V2Tag tone={verdictTone[data.verdict]} className="relative">
            <span className="sr-only">{t("verdictLabel")} </span>
            {t(`verdict.${data.verdict}`)}
          </V2Tag>
          {data.linkedinUrl === undefined ? null : (
            <a
              href={data.linkedinUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("linkedinLabel", { name: data.name })}
              className={v2PillVariants({ variant: "quiet", size: "compact" })}
            >
              {t("linkedin")}
              <ExternalLinkIcon aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
      <MustHaveList items={data.mustHaves} />
      <ContactChips contacts={data.contacts} />
      {decision.state === "awaiting" ? (
        <DecisionControls
          actions={actions}
          decision={decision}
          idPrefix={id}
          name={data.name}
        />
      ) : (
        <p className="type-v2-body">
          <strong>{t("stage.label")}</strong>{" "}
          {decision.detail === undefined
            ? t(`stage.${decision.stage}`)
            : t("stageDetail", {
                stage: t(`stage.${decision.stage}`),
                detail: decision.detail,
              })}
        </p>
      )}
    </V2ChatCard>
  );
}
