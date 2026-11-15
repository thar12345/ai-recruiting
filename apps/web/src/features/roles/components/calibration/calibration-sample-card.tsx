"use client";

import {
  useActionState,
  useId,
  useState,
  useTransition,
  type FormEvent,
} from "react";

import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  idleSourcingCalibrationActionState,
  sourcingCalibrationFieldNames,
  type SourcingCalibrationActionErrorCode,
  type SourcingCalibrationActionState,
} from "@/features/roles/sourcing-calibration-action-state";
import { labelSourcingSampleAction } from "@/features/roles/sourcing-calibration-actions";
import type { SourcingCalibrationSampleView } from "@/features/roles/sourcing-calibration-view-model";

import { CandidateProfileCard } from "@/features/roles/components/candidate-review/candidate-profile-card";
import {
  CalibrationVerdictPicker,
  calibrationAnswersComplete,
  emptyCalibrationAnswers,
  type CalibrationAnswers,
} from "./calibration-verdict-picker";
import { useSourcingPollHold } from "@/features/roles/components/sourcing/sourcing-status-poller";

const errorKey = {
  already_labelled: "errors.alreadyLabelled",
  conflict: "errors.conflict",
  criteria_changed: "errors.criteriaChanged",
  expired: "errors.expired",
  forbidden: "errors.forbidden",
  invalid: "errors.invalid",
  not_labellable: "errors.notLabellable",
  suppressed: "errors.suppressed",
  unavailable: "errors.unavailable",
} as const satisfies Record<SourcingCalibrationActionErrorCode, string>;

/** Retrying cannot turn these into a stored label, so the form stops. */
const terminalCodes: ReadonlySet<SourcingCalibrationActionErrorCode> = new Set([
  "already_labelled",
  "criteria_changed",
  "expired",
  "not_labellable",
  "suppressed",
]);

async function safelyLabel(
  state: SourcingCalibrationActionState,
  formData: FormData,
): Promise<SourcingCalibrationActionState> {
  try {
    return await labelSourcingSampleAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { code: "unavailable", status: "error" };
  }
}

/**
 * PRO-351. One sampled profile with its calibration questions. The profile is
 * the same card a reviewer sees, with no match evidence, band or verdict: only
 * the saved profile and the questions. A saved label collapses the form to a
 * confirmation in place, so focus is never lost to a re-render.
 */
export function CalibrationSampleCard({
  asOfUtc,
  labelled,
  onLabelled,
  roleId,
  sample,
}: Readonly<{
  asOfUtc: string;
  /** Already labelled by this Member in this visit, before this card mounted. */
  labelled: boolean;
  onLabelled: (sampleId: string) => void;
  roleId: string;
  sample: SourcingCalibrationSampleView;
}>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const ts = useTranslations("Product.Role.sourcing");
  const [answers, setAnswers] = useState<CalibrationAnswers>(
    emptyCalibrationAnswers,
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, action, actionPending] = useActionState<
    SourcingCalibrationActionState,
    FormData
  >(async (previous, formData) => {
    const result = await safelyLabel(previous, formData);
    if (result.status === "success") onLabelled(sample.sampleId);
    return result;
  }, idleSourcingCalibrationActionState);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  useSourcingPollHold(pending);
  const hintId = useId();
  const complete = calibrationAnswersComplete(sample.criteria, answers);
  const terminal = state.status === "error" && terminalCodes.has(state.code);
  const locked = pending || terminal;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!complete || locked) return;
    // A request that failed for a reason other than "unavailable" was seen by
    // the database, so a changed answer needs a new key; an unavailable one may
    // not have been, so it retries with the same key and replays if it was.
    const requestKey =
      state.status === "error" && state.code !== "unavailable"
        ? crypto.randomUUID()
        : idempotencyKey;
    if (requestKey !== idempotencyKey) setIdempotencyKey(requestKey);
    const data = new FormData();
    data.set(sourcingCalibrationFieldNames.roleId, roleId);
    data.set(sourcingCalibrationFieldNames.sampleId, sample.sampleId);
    data.set(
      sourcingCalibrationFieldNames.strategyVersionId,
      sample.strategyVersionId,
    );
    data.set(
      sourcingCalibrationFieldNames.criterionVerdicts,
      JSON.stringify(
        sample.criteria.map((criterion) => ({
          strategyCriterionId: criterion.strategyCriterionId,
          verdict: answers.verdicts[criterion.strategyCriterionId],
        })),
      ),
    );
    data.set(
      sourcingCalibrationFieldNames.overallWouldApprove,
      answers.wouldApprove === true ? "true" : "false",
    );
    data.set(sourcingCalibrationFieldNames.note, answers.note);
    data.set(sourcingCalibrationFieldNames.idempotencyKey, requestKey);
    startTransition(() => action(data));
  };

  let footer;
  if (state.status === "success" || labelled) {
    footer = (
      <p className="flex items-center gap-2 text-sm" role="status">
        <CheckIcon aria-hidden="true" className="size-4" />
        {t("labelled")}
      </p>
    );
  } else if (sample.profile === null) {
    footer = (
      <p className="text-sm text-muted-foreground">{t("cannotLabel")}</p>
    );
  } else {
    footer = (
      <form
        className="flex w-full min-w-0 flex-col gap-4"
        noValidate
        onSubmit={submit}
      >
        <CalibrationVerdictPicker
          answers={answers}
          criteria={sample.criteria}
          disabled={locked}
          onChange={setAnswers}
        />
        {state.status === "error" ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("errors.title")}</AlertTitle>
            <AlertDescription>{t(errorKey[state.code])}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-col gap-1">
          <Button
            aria-describedby={complete ? undefined : hintId}
            className="self-start"
            disabled={!complete || locked}
            type="submit"
          >
            {pending ? t("saving") : t("submit")}
          </Button>
          {complete ? null : (
            <p className="type-caption text-muted-foreground" id={hintId}>
              {t("pickAllFirst")}
            </p>
          )}
        </div>
      </form>
    );
  }

  return (
    <CandidateProfileCard
      asOfUtc={asOfUtc}
      footer={footer}
      fullName={sample.fullName}
      headline={sample.headline}
      linkedinLabel={ts("results.linkedinLink", { name: sample.fullName })}
      linkedinUrl={sample.linkedinUrl}
      profile={sample.profile}
    />
  );
}
