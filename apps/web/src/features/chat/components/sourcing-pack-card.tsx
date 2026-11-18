import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import { SourcingPackStatusBadge } from "@/features/chat/components/sourcing-pack-status-badge";
import { PackOpenButton } from "@/features/chat/components/pack-open-button";
import { usePackPanelHost } from "@/features/chat/pack-panel-host";
import { SuppressionGate } from "@/features/chat/components/suppression-gate";
import type {
  SourcingPackChipModel,
  SourcingPackModel,
} from "@/features/chat/tool-result-view-model";

const maximumInitials = 5;
const maximumRequirementLabels = 6;

/**
 * One band's candidates as initials. Each goes through the suppression gate:
 * the card offers no contact action, so the gate draws only its label, and a
 * suppressed person is marked in words next to their initials. The "+N" is the
 * band's own total less the initials shown, not the candidates the pack read,
 * which can be fewer than the band holds.
 */
function CandidateInitials({
  candidates,
  checkedPersonIds,
  label,
  suppressedPersonIds,
  total,
}: Readonly<{
  candidates: readonly SourcingPackChipModel[];
  checkedPersonIds: readonly string[] | undefined;
  label: string;
  suppressedPersonIds: readonly string[] | undefined;
  total: number;
}>) {
  const t = useTranslations("Product.Chat.toolResult.pack");
  if (candidates.length === 0) return null;
  const hidden = total - Math.min(candidates.length, maximumInitials);
  return (
    <ul
      aria-label={label}
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {candidates.slice(0, maximumInitials).map((candidate) => (
        <li
          className="flex items-center gap-1 rounded-4xl border border-border px-2 py-0.5"
          key={candidate.candidateId}
        >
          <span className="type-body font-semibold">{candidate.initials}</span>
          <SuppressionGate
            checkedPersonIds={checkedPersonIds}
            personId={candidate.personId}
            suppressedPersonIds={suppressedPersonIds}
          >
            {null}
          </SuppressionGate>
        </li>
      ))}
      {hidden > 0 ? (
        <li className="type-body text-muted-foreground">
          {t("moreCandidates", { count: hidden })}
        </li>
      ) : null}
    </ul>
  );
}

/**
 * A candidate pack in the chat: who it holds as initials, how many, what it was
 * searched for, and where to open it: the side panel where the chat has one, the
 * Candidates tab otherwise. Names and profiles are read in the panel.
 */
export function SourcingPackCard({
  model,
}: Readonly<{ model: SourcingPackModel }>) {
  const t = useTranslations("Product.Chat.toolResult.pack");
  const host = usePackPanelHost();
  const hiddenLabels =
    model.requirementLabels.length - maximumRequirementLabels;
  const checked = model.checkedPersonIds?.map((id) => id.toLowerCase());
  const suppressed = new Set(
    model.suppressedPersonIds?.map((id) => id.toLowerCase()),
  );
  const initials =
    checked === undefined
      ? undefined
      : [...model.matchCandidates, ...model.nearMissCandidates]
          .filter(({ personId }) => {
            const id = personId.toLowerCase();
            return checked.includes(id) && !suppressed.has(id);
          })
          .map((candidate) => candidate.initials);
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="type-reading font-semibold">
            {t("heading", { run: model.runNumber })}
          </p>
          <SourcingPackStatusBadge status={model.status} />
        </div>
        <p className="type-reading text-muted-foreground">
          {t("thread", { thread: model.threadNumber })}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <CandidateInitials
          candidates={model.matchCandidates}
          checkedPersonIds={model.checkedPersonIds}
          label={t("matches")}
          suppressedPersonIds={model.suppressedPersonIds}
          total={model.matches}
        />
        <CandidateInitials
          candidates={model.nearMissCandidates}
          checkedPersonIds={model.checkedPersonIds}
          label={t("nearMisses")}
          suppressedPersonIds={model.suppressedPersonIds}
          total={model.nearMisses}
        />
      </div>
      {model.requirementLabels.length === 0 ? null : (
        <div className="flex flex-col gap-1">
          <p className="type-reading font-medium text-muted-foreground">
            {t("requirements")}
          </p>
          <ul
            aria-label={t("requirements")}
            className="flex flex-col gap-0.5 type-reading"
          >
            {model.requirementLabels
              .slice(0, maximumRequirementLabels)
              .map((label, index) => (
                <li className="break-words" key={`${String(index)}-${label}`}>
                  {label}
                </li>
              ))}
            {hiddenLabels > 0 ? (
              <li className="text-muted-foreground">
                {t("moreRequirements", { count: hiddenLabels })}
              </li>
            ) : null}
          </ul>
        </div>
      )}
      <PackOpenButton
        fallbackHref={model.href}
        initials={initials}
        label={
          host === null
            ? t("openLabel", { run: model.runNumber })
            : t("openInPanelLabel", { run: model.runNumber })
        }
        matches={model.matches}
        nearMisses={model.nearMisses}
        opener={model.opener}
      />
    </Card>
  );
}
