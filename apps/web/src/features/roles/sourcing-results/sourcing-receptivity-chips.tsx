import { CircleIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  candidateSignalFlagKeys,
  reviewedCandidateSignalPolicy,
  type CandidateResultSignals,
} from "@provena/contracts/browser";

import { Badge } from "@/components/ui/badge";

type Direction = "lowers" | "neutral" | "raises";

const directionPresentation = Object.freeze({
  lowers: Object.freeze({ icon: MinusIcon, variant: "warning" }),
  neutral: Object.freeze({ icon: CircleIcon, variant: "outline" }),
  raises: Object.freeze({ icon: PlusIcon, variant: "success" }),
} as const);

function directionOf(weight: number | null): Direction {
  if (weight === null || weight === 0) return "neutral";
  return weight > 0 ? "raises" : "lowers";
}

/**
 * Only met signals become chips. The sign comes from the reviewed policy the
 * signals were computed under; an unfamiliar policy shows no invented weight.
 * A reviewed weight of zero retires a signal, so it stays counted as known but
 * is never shown as a met chip.
 */
export function SourcingReceptivityChips({
  signals,
}: Readonly<{ signals: CandidateResultSignals }>) {
  const t = useTranslations("Product.Role.sourcing.surface.receptivity");
  const weights =
    reviewedCandidateSignalPolicy(signals.policyId)?.content.weights ?? null;
  const met = candidateSignalFlagKeys.filter(
    (key) => signals.flags[key] === "met" && weights?.[key] !== 0,
  );
  const known = candidateSignalFlagKeys.filter(
    (key) => signals.flags[key] !== "unknown",
  ).length;
  return (
    <div className="flex flex-col gap-2" data-slot="sourcing-receptivity">
      <p className="type-label">
        {t("score", { score: signals.receptivityScore })}
      </p>
      {met.length === 0 ? (
        <p className="type-caption text-muted-foreground">{t("noneMet")}</p>
      ) : (
        <ul aria-label={t("chipsLabel")} className="flex flex-wrap gap-1.5">
          {met.map((key) => {
            const weight = weights?.[key] ?? null;
            const direction = directionOf(weight);
            const { icon: Icon, variant } = directionPresentation[direction];
            return (
              <li data-signal={key} key={key}>
                <Badge className="h-auto whitespace-normal" variant={variant}>
                  <Icon aria-hidden="true" data-icon="inline-start" />
                  <span>{t(`flags.${key}`)}</span>
                  {weight === null || direction === "neutral" ? null : (
                    <span>
                      {t(`points.${direction}`, {
                        points: Math.abs(weight),
                      })}
                    </span>
                  )}
                  <span className="sr-only">{t(`direction.${direction}`)}</span>
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      <p className="type-caption text-muted-foreground">
        {t("coverage", {
          known,
          percent: signals.signalCoverageBp / 10_000,
          total: candidateSignalFlagKeys.length,
        })}
      </p>
    </div>
  );
}
