"use client";

import { useActionState, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import { SparklesIcon } from "lucide-react";

import { campaignRedraftComplaints } from "@provena/domain";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requestCampaignCopyDraftAction } from "@/features/outreach/sequence-actions";
import {
  idleSequenceDraftRequestState,
  type SequenceDraftErrorCode,
  type SequenceDraftRequestState,
} from "@/features/outreach/sequence-action-state";

/**
 * Asking the agent to write, and asking it to write again.
 *
 * `screens.md` SC1, SC3, SC24 and SC25. The two are one file because they post
 * to one Server Action and differ only in what they carry: a first draft has no
 * copy to object to, and a redraft may not run without saying what was wrong.
 *
 * Both are dialogs or plain buttons rather than parts of the editor's form,
 * because the editor's form saves copy and this one asks for it; nesting the
 * second inside the first would be invalid markup and would submit the wrong
 * thing on Enter.
 */

/**
 * The shape a first draft asks for: three emails over the first week, which is
 * `architecture.md` §2's default anatomy. A redraft asks for the shape the
 * stored version already has, so this is only ever the opening move.
 */
const firstDraftDayOffsets = Object.freeze([0, 3, 7]);

const errorKeys = {
  "campaign-locked": "campaignLocked",
  "company-brain-pending": "companyBrainPending",
  conflict: "conflict",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "reason-required": "reasonRequired",
  "role-brain-not-approved": "roleBrainNotApproved",
  unavailable: "unavailable",
} as const satisfies Readonly<Record<SequenceDraftErrorCode, string>>;

const complaintKeys = {
  inaccurate: "inaccurate",
  too_generic: "tooGeneric",
  too_long: "tooLong",
  weak_subject: "weakSubject",
  wrong_emphasis: "wrongEmphasis",
  wrong_tone: "wrongTone",
} as const;

function SubmitButton({
  label,
  pendingLabel,
}: Readonly<{ label: string; pendingLabel: string }>) {
  const { pending } = useFormStatus();

  return (
    <Button disabled={pending} type="submit">
      {pending ? pendingLabel : label}
    </Button>
  );
}

/**
 * A first draft, or a retry of one. It carries no complaint, because there is
 * no stored copy to complain about.
 */
export function DraftSequenceButton({
  label,
  roleId,
  variant = "default",
}: Readonly<{
  label: string;
  roleId: string;
  variant?: "default" | "outline";
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  // One key per attempt, replaced once each has come back, the way the editor's
  // save does it. Rotating here rather than in an effect is what keeps a
  // refused request from claiming the key the next press needs.
  const [state, action] = useActionState(
    async (previous: SequenceDraftRequestState, formData: FormData) => {
      const result = await requestCampaignCopyDraftAction(previous, formData);
      setIdempotencyKey(crypto.randomUUID());
      return result;
    },
    idleSequenceDraftRequestState,
  );
  const messageId = useId();

  return (
    <form action={action} className="flex flex-col gap-2">
      <input name="baseStepPosition" type="hidden" value="" />
      <input name="baseVersionId" type="hidden" value="" />
      <input name="complaints" type="hidden" value="[]" />
      <input
        name="dayOffsets"
        type="hidden"
        value={JSON.stringify(firstDraftDayOffsets)}
      />
      <input
        name="idempotencyKey"
        readOnly
        type="hidden"
        value={idempotencyKey}
      />
      <input name="note" type="hidden" value="" />
      <input name="roleId" type="hidden" value={roleId} />
      <input name="scope" type="hidden" value="sequence" />
      <input name="wanted" type="hidden" value="" />
      <DraftSubmit
        describedBy={state.status === "error" ? messageId : undefined}
        label={label}
        variant={variant}
      />
      {state.status === "error" ? (
        <p className="text-sm text-destructive" id={messageId} role="alert">
          {t(`redraft.errors.${errorKeys[state.code]}`)}
        </p>
      ) : null}
    </form>
  );
}

function DraftSubmit({
  describedBy,
  label,
  variant,
}: Readonly<{
  describedBy: string | undefined;
  label: string;
  variant: "default" | "outline";
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const { pending } = useFormStatus();

  return (
    <Button
      aria-describedby={describedBy}
      disabled={pending}
      type="submit"
      variant={variant}
    >
      <SparklesIcon data-icon="inline-start" aria-hidden="true" />
      {pending ? t("redraft.submitPending") : label}
    </Button>
  );
}

/**
 * PRD V1-OUT-39, `screens.md` SC24. A redraft collects the complaint first: the
 * chips are the common ones, the free text is the CPL's own words, and what
 * they want instead is welcome but is not a reason, because it does not say
 * what is wrong with the copy that is there.
 */
export function RedraftDialog({
  dayOffsets,
  onOpenChange,
  open,
  roleId,
  stepPosition,
  versionId,
}: Readonly<{
  dayOffsets: readonly number[];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  roleId: string;
  /** Null redrafts the whole sequence; SC25's header action. */
  stepPosition: number | null;
  versionId: string;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const [complaints, setComplaints] = useState<readonly string[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  // The dialog closes on the answer rather than on the click, so a refusal --
  // a redraft with no reason, a draft already running -- stays on screen with
  // what the CPL typed still in it.
  const [state, action] = useActionState(
    async (previous: SequenceDraftRequestState, formData: FormData) => {
      const result = await requestCampaignCopyDraftAction(previous, formData);
      setIdempotencyKey(crypto.randomUUID());
      if (result.status === "requested") {
        setComplaints([]);
        onOpenChange(false);
      }
      return result;
    },
    idleSequenceDraftRequestState,
  );
  const fieldId = useId();

  function toggle(complaint: string, checked: boolean): void {
    setComplaints((current) =>
      checked
        ? current.includes(complaint)
          ? current
          : [...current, complaint]
        : current.filter((entry) => entry !== complaint),
    );
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg" closeLabel={t("redraft.close")}>
        <DialogHeader>
          <DialogTitle>
            {stepPosition === null
              ? t("redraft.titleSequence")
              : t("redraft.titleStep", { step: stepPosition })}
          </DialogTitle>
          <DialogDescription>{t("redraft.description")}</DialogDescription>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-4">
          <input
            name="baseStepPosition"
            type="hidden"
            value={stepPosition === null ? "" : String(stepPosition)}
          />
          <input name="baseVersionId" type="hidden" value={versionId} />
          <input
            name="complaints"
            type="hidden"
            value={JSON.stringify(complaints)}
          />
          <input
            name="dayOffsets"
            type="hidden"
            value={JSON.stringify([...dayOffsets])}
          />
          <input
            name="idempotencyKey"
            readOnly
            type="hidden"
            value={idempotencyKey}
          />
          <input name="roleId" type="hidden" value={roleId} />
          <input
            name="scope"
            type="hidden"
            value={stepPosition === null ? "sequence" : "step"}
          />

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">
              {t("redraft.complaintsLabel")}
            </legend>
            {campaignRedraftComplaints.map((complaint) => (
              <div className="flex items-center gap-2" key={complaint}>
                <Checkbox
                  checked={complaints.includes(complaint)}
                  id={`${fieldId}-${complaint}`}
                  onCheckedChange={(checked) => toggle(complaint, checked)}
                />
                <Label htmlFor={`${fieldId}-${complaint}`}>
                  {t(`redraft.complaints.${complaintKeys[complaint]}`)}
                </Label>
              </div>
            ))}
          </fieldset>

          <Field>
            <FieldLabel htmlFor={`${fieldId}-note`}>
              {t("redraft.noteLabel")}
            </FieldLabel>
            <Textarea
              aria-describedby={`${fieldId}-note-description`}
              id={`${fieldId}-note`}
              maxLength={2_000}
              name="note"
              rows={3}
            />
            <FieldDescription id={`${fieldId}-note-description`}>
              {t("redraft.noteDescription")}
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${fieldId}-wanted`}>
              {t("redraft.wantedLabel")}
            </FieldLabel>
            <Textarea
              aria-describedby={`${fieldId}-wanted-description`}
              id={`${fieldId}-wanted`}
              maxLength={2_000}
              name="wanted"
              rows={3}
            />
            <FieldDescription id={`${fieldId}-wanted-description`}>
              {t("redraft.wantedDescription")}
            </FieldDescription>
          </Field>

          {state.status === "error" ? (
            <p className="text-sm text-destructive" role="alert">
              {t(`redraft.errors.${errorKeys[state.code]}`)}
            </p>
          ) : null}

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("redraft.cancel")}
            </DialogClose>
            <SubmitButton
              label={t("redraft.submit")}
              pendingLabel={t("redraft.submitPending")}
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The button and the dialog together, for the one place that needs both: the
 * card's own Redraft all. The editor keeps a single hoisted dialog instead and
 * gives each step a plain trigger, because one dialog per step is one focus
 * trap per step.
 */
export function RedraftButton({
  dayOffsets,
  roleId,
  versionId,
}: Readonly<{
  dayOffsets: readonly number[];
  roleId: string;
  versionId: string;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const [open, setOpen] = useState(false);

  return (
    <>
      <RedraftTrigger label={t("redraft.all")} onClick={() => setOpen(true)} />
      <RedraftDialog
        dayOffsets={dayOffsets}
        key={open ? "open" : "closed"}
        onOpenChange={setOpen}
        open={open}
        roleId={roleId}
        stepPosition={null}
        versionId={versionId}
      />
    </>
  );
}

/** The affordance itself, so every entry point into SC24 looks the same. */
export function RedraftTrigger({
  label,
  onClick,
}: Readonly<{ label: string; onClick: () => void }>) {
  return (
    <Button onClick={onClick} size="sm" type="button" variant="outline">
      <SparklesIcon data-icon="inline-start" aria-hidden="true" />
      {label}
    </Button>
  );
}
