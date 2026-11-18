import Link from "next/link";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SuppressionGate } from "@/features/chat/components/suppression-gate";
import type { SourcingRequirementVerdict } from "@provena/contracts";
import type { CandidateProfileModel } from "@/features/chat/tool-result-view-model";

const verdictKey = {
  met: "candidate.verdict.met",
  not_confirmed: "candidate.verdict.notConfirmed",
  short: "candidate.verdict.short",
} as const satisfies Record<SourcingRequirementVerdict, string>;

const bandKey = {
  match: "candidate.band.match",
  near_miss: "candidate.band.nearMiss",
} as const satisfies Record<CandidateProfileModel["band"], string>;

const verdictVariant = {
  met: "success",
  not_confirmed: "outline",
  short: "warning",
} as const satisfies Record<SourcingRequirementVerdict, string>;

/** One candidate: who they are, how long they have worked, and each requirement in words. */
export function CandidateProfileCard({
  model,
}: Readonly<{ model: CandidateProfileModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  const where = [
    model.currentTitle !== null && model.currentCompanyName !== null
      ? t("candidate.at", {
          company: model.currentCompanyName,
          title: model.currentTitle,
        })
      : (model.currentTitle ?? model.currentCompanyName),
    model.location,
  ].filter((part): part is string => part !== null);
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="type-reading font-semibold break-words">
            {model.fullName}
          </p>
          <Badge
            size="lg"
            variant={model.band === "match" ? "success" : "warning"}
          >
            {t(bandKey[model.band])}
          </Badge>
          <SuppressionGate
            checkedPersonIds={model.checkedPersonIds}
            personId={model.personId}
            suppressedPersonIds={model.suppressedPersonIds}
          >
            {null}
          </SuppressionGate>
        </div>
        {model.headline === null ? null : (
          <p className="type-reading break-words">{model.headline}</p>
        )}
        {where.map((line) => (
          <p className="type-body break-words text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
        {model.yearsOfExperience === null ? null : (
          <p className="type-body text-muted-foreground">
            {t("candidate.experience", { count: model.yearsOfExperience })}
          </p>
        )}
        {model.monthsInCurrentRole === null ? null : (
          <p className="type-body text-muted-foreground">
            {t("candidate.inRole", { count: model.monthsInCurrentRole })}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="type-body text-muted-foreground">
          {t("candidate.requirements")}
        </p>
        {model.requirements.length === 0 ? (
          <p className="type-body text-muted-foreground">
            {t("candidate.noRequirements")}
          </p>
        ) : (
          <ul
            aria-label={t("candidate.requirements")}
            className="flex flex-col gap-1.5"
          >
            {model.requirements.map((requirement) => (
              <li
                className="flex min-w-0 flex-col gap-0.5"
                key={requirement.label}
              >
                <div className="flex flex-wrap items-center gap-2 type-reading">
                  <span className="min-w-0 break-words">
                    {requirement.label}
                  </span>
                  <Badge
                    size="lg"
                    variant={verdictVariant[requirement.verdict]}
                  >
                    {t(verdictKey[requirement.verdict])}
                  </Badge>
                </div>
                {requirement.explanation === null ? null : (
                  <p className="type-body break-words text-muted-foreground">
                    {requirement.explanation}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={model.href}
        >
          {t("candidate.open")}
        </Link>
      </div>
    </Card>
  );
}
