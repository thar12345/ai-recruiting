"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import { V2Card } from "../../kit/v2-card";
import { V2PillButton } from "../../kit/v2-pill-button";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "../../kit/v2-table-card";
import {
  contactKinds,
  sampleToday,
  type ContactKind,
} from "../../sample-data/candidates";
import { sampleAccount } from "../../sample-data/shared";
import {
  companyOf,
  effectiveMethods,
  enrichButtonMode,
  isoDate,
  roleOf,
  type CandidateRecord,
  type EnrichState,
} from "../lib/candidates-view";
import { candidateDetailId } from "./candidates-table";
import { CheckedOnText } from "./checked-on-text";
import { ContactStatusTag } from "./contact-status-tag";

const linkKinds: readonly ContactKind[] = ["linkedin", "x"];

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

export function CandidateDetail({
  candidate,
  enrichState,
  onClose,
  onEnrich,
}: Readonly<{
  candidate: CandidateRecord;
  enrichState: EnrichState | undefined;
  onClose: () => void;
  onEnrich: () => void;
}>) {
  const t = useTranslations("V2.Candidates.detail");
  const kinds = useTranslations("V2.Candidates.contactKind");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const methods = effectiveMethods(candidate, enrichState);
  const mode = enrichButtonMode(candidate, enrichState);
  const running = mode === "running";
  const kindLabels = {
    email: kinds("email"),
    phone: kinds("phone"),
    linkedin: kinds("linkedin"),
    x: kinds("x"),
  } as const satisfies Record<ContactKind, string>;
  const approved =
    candidate.approvedOn === sampleToday
      ? t("approvedToday", { name: sampleAccount.name })
      : t("approved", {
          name: sampleAccount.name,
          date: isoDate(candidate.approvedOn),
        });
  const headingId = `${candidateDetailId}-heading`;

  // The panel mounts when a name is opened; reading starts at its heading.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function enrichLabel(): string {
    if (mode === "running") return t("enriching");
    return mode === "rerun" ? t("rerun") : t("enrichNow");
  }

  return (
    <V2Card className="p-5">
      <section
        id={candidateDetailId}
        aria-labelledby={headingId}
        className="flex flex-col gap-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2
              id={headingId}
              ref={headingRef}
              tabIndex={-1}
              className={`type-v2-section-title ${focusRing}`}
            >
              {candidate.name}
            </h2>
            <p>{candidate.headline}</p>
            <p className="type-v2-small text-v2-muted-foreground">
              {t("byline", {
                role: roleOf(candidate).title,
                company: companyOf(candidate).name,
                approved,
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {mode === "hidden" ? null : (
              <V2PillButton
                variant="secondary"
                onClick={onEnrich}
                disabled={running}
                aria-busy={running}
              >
                {enrichLabel()}
              </V2PillButton>
            )}
            <V2PillButton variant="secondary" onClick={onClose}>
              {t("close")}
            </V2PillButton>
          </div>
        </div>

        <div role="status" className="type-v2-small text-v2-muted-foreground">
          {running ? t("enrichingStatus", { name: candidate.name }) : null}
        </div>
        {enrichState === "failed" ? (
          <p role="alert" className="font-semibold text-v2-error">
            {t("enrichFailed")}
          </p>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <h3 className="font-semibold">{t("contactDetails")}</h3>
          <p className="type-v2-small text-v2-muted-foreground">
            {t("policy")}
          </p>
        </div>

        <div
          role="region"
          aria-label={t("tableLabel", { name: candidate.name })}
          tabIndex={0}
          className={`overflow-x-auto rounded-xl border border-v2-border ${focusRing}`}
        >
          <V2Table className="min-w-[47.5rem]">
            <V2TableHeader>
              <tr>
                <V2TableHead>{t("columns.type")}</V2TableHead>
                <V2TableHead>{t("columns.value")}</V2TableHead>
                <V2TableHead>{t("columns.status")}</V2TableHead>
                <V2TableHead>{t("columns.source")}</V2TableHead>
                <V2TableHead>{t("columns.checked")}</V2TableHead>
              </tr>
            </V2TableHeader>
            <V2TableBody>
              {contactKinds.map((kind) => {
                const method = methods[kind];
                const isLink =
                  linkKinds.includes(kind) && method.value !== null;

                return (
                  <V2TableRow key={kind}>
                    <V2TableCell className="font-semibold">
                      {kindLabels[kind]}
                    </V2TableCell>
                    <V2TableCell className="[overflow-wrap:anywhere]">
                      {method.value === null ? (
                        <span className="text-v2-muted-foreground">
                          {method.status === "pending"
                            ? t("notLookedUp")
                            : t("noResult")}
                        </span>
                      ) : isLink ? (
                        <a
                          href={`https://${method.value}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t("linkLabel", { value: method.value })}
                          className={`inline-flex min-h-6 items-center font-medium text-v2-accent underline underline-offset-3 ${focusRing}`}
                        >
                          {method.value}
                        </a>
                      ) : (
                        <span>{method.value}</span>
                      )}
                    </V2TableCell>
                    <V2TableCell>
                      <ContactStatusTag status={method.status} />
                    </V2TableCell>
                    <V2TableCell className="text-v2-muted-foreground">
                      {method.status === "pending" &&
                      method.checked.kind === "notYet"
                        ? t("noSource")
                        : t("source")}
                    </V2TableCell>
                    <V2TableCell className="text-v2-muted-foreground">
                      <CheckedOnText checked={method.checked} />
                    </V2TableCell>
                  </V2TableRow>
                );
              })}
            </V2TableBody>
          </V2Table>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="flex flex-1 basis-72 flex-col gap-1 rounded-xl bg-v2-subtle px-3.5 py-3">
            <span className="type-v2-small text-v2-muted-foreground">
              {t("dncLabel")}
            </span>
            <span className="font-semibold">
              {candidate.suppressedOn === null
                ? t("dncClear")
                : t("dncListed", { date: isoDate(candidate.suppressedOn) })}
            </span>
            {mode === "hidden" ? (
              <span className="type-v2-small text-v2-muted-foreground">
                {t("blocked")}
              </span>
            ) : null}
          </div>
          <div className="flex flex-1 basis-72 flex-col gap-1 rounded-xl bg-v2-subtle px-3.5 py-3">
            <span className="type-v2-small text-v2-muted-foreground">
              {t("outreachLabel")}
            </span>
            <span className="font-semibold">{candidate.outreachNote}</span>
          </div>
        </div>
      </section>
    </V2Card>
  );
}
