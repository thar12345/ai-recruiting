"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton, v2PillVariants } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type {
  SampleSourcingResult,
  SourcingRejectReason,
  SourcingVerdict,
} from "../../../sample-data/sourcing";
import { CandidateProfile } from "./candidate-profile";
import { JudgeCheck } from "./judge-check";
import { RejectReasons } from "./reject-reasons";

const verdictTone = {
  strong: "strong",
  maybe: "positive",
  secondLook: "neutral",
} as const satisfies Record<SourcingVerdict, "strong" | "positive" | "neutral">;

/**
 * One result waiting for a Member's decision. The decision callbacks receive
 * when the card first showed, so the recorded dwell time is the real one.
 */
export function CandidateCard({
  headingRef,
  onApprove,
  onReject,
  result,
}: Readonly<{
  headingRef: (element: HTMLHeadingElement | null) => void;
  onApprove: (shownAtMs: number) => void;
  onReject: (
    reasons: readonly SourcingRejectReason[],
    note: string,
    shownAtMs: number,
  ) => void;
  result: SampleSourcingResult;
}>) {
  const t = useTranslations("V2.Sourcing.queue");
  const tDecision = useTranslations(
    "Product.AutonomousSourcing.role.review.decision",
  );
  const headingId = useId();
  const shownAtMs = useRef(0);
  const rejectButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    shownAtMs.current = Date.now();
  }, []);

  useEffect(() => {
    if (rejecting || !restoreFocus.current) return;
    restoreFocus.current = false;
    rejectButtonRef.current?.focus();
  }, [rejecting]);

  function cancelReject() {
    restoreFocus.current = true;
    setRejecting(false);
  }

  return (
    <article aria-labelledby={headingId}>
      <V2Card className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3
              id={headingId}
              ref={headingRef}
              tabIndex={-1}
              className="type-v2-section-title"
            >
              {result.name}
            </h3>
            <span className="font-medium">{result.headline}</span>
            <span className="type-v2-small text-v2-muted-foreground">
              {t("meta", {
                location: result.location,
                tenure: result.tenure,
                persona: result.personaCompany,
              })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <V2Tag tone={verdictTone[result.verdict]}>
              {t(`verdict.${result.verdict}`)}
            </V2Tag>
            <a
              href={result.linkedinUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("linkedinLabel", { name: result.name })}
              className={v2PillVariants({ variant: "quiet", size: "compact" })}
            >
              {t("linkedin")}
              <ExternalLinkIcon aria-hidden="true" />
            </a>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[3fr_2fr]">
          <CandidateProfile result={result} />
          <JudgeCheck checks={result.checks} />
        </div>
        <div className="flex flex-col gap-1 border-t border-v2-border pt-4">
          <p>
            <strong>{t("stillToCheck")}</strong> {result.stillToCheck}
          </p>
          <p>
            <strong>{t("openness")}</strong>{" "}
            {t("opennessValue", {
              score: result.openness.score,
              signals: result.openness.signals,
            })}
          </p>
          <p className="type-v2-small text-v2-muted-foreground">
            {t("opennessHint")}
          </p>
        </div>
        {rejecting ? (
          <RejectReasons
            onCancel={cancelReject}
            onReject={(reasons, note) =>
              onReject(reasons, note, shownAtMs.current)
            }
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            <V2PillButton
              aria-label={tDecision("approveTitle", { name: result.name })}
              onClick={() => onApprove(shownAtMs.current)}
            >
              {tDecision("approve")}
            </V2PillButton>
            <V2PillButton
              ref={rejectButtonRef}
              variant="secondary"
              aria-label={tDecision("rejectTitle", { name: result.name })}
              onClick={() => setRejecting(true)}
            >
              {tDecision("reject")}
            </V2PillButton>
          </div>
        )}
      </V2Card>
    </article>
  );
}
