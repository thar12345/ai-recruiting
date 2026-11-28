"use client";
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import type { SendingEnrollmentStatus } from "@provena/domain";
import type {
  LinkedInControlOperatorReason,
  LinkedInControlUnknownReason,
} from "@provena/application";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  activateLinkedInRoleAction,
  pauseLinkedInRoleAction,
  resumeLinkedInRoleAction,
  stopLinkedInEnrollmentAction,
} from "../linkedin-control-actions";
import {
  idleLinkedInActivateState,
  idleLinkedInControlState,
  idleLinkedInResumeState,
  type LinkedInActivateActionState,
  type LinkedInControlActionState,
  type LinkedInResumeActionState,
} from "../linkedin-control-action-state";
import {
  linkedInResumeAvailability,
  type LinkedInActivationContext,
  type LinkedInControlData,
  type LinkedInControlExecutionItem,
  type LinkedInControlProgress,
} from "../linkedin-control-view";

type Target =
  | Readonly<{
      kind: "pause";
      roleId: string;
      generation: number;
      available: boolean;
    }>
  | Readonly<{
      kind: "stop";
      roleId: string;
      enrollmentId: string;
      status: SendingEnrollmentStatus;
      candidateName: string;
    }>;
const errorKeys = {
  invalid: "errors.invalid",
  forbidden: "errors.forbidden",
  not_found: "errors.notFound",
  not_activated: "errors.notActivated",
  conflict: "errors.conflict",
  incomplete: "errors.incomplete",
  unavailable: "errors.unavailable",
} as const;
const activateErrorKeys = {
  invalid: "errors.invalid",
  forbidden: "errors.forbidden",
  not_found: "errors.notFound",
  conflict: "errors.conflict",
  review_required: "activate.errors.reviewRequired",
  sender_unavailable: "activate.errors.senderUnavailable",
  role_unavailable: "activate.errors.roleUnavailable",
  unavailable: "errors.unavailable",
} as const;
const progressKeys = {
  requested: "remote.progress.requested",
  retrying: "remote.progress.retrying",
  sent: "remote.progress.sent",
  acknowledged: "remote.progress.acknowledged",
  observed_paused: "remote.progress.observedPaused",
  observed_inactive: "remote.progress.observedInactive",
  contradiction: "remote.progress.contradiction",
  no_remote_resource: "remote.progress.noRemoteResource",
} as const satisfies Record<
  Exclude<LinkedInControlProgress, "unknown" | "needs_review">,
  string
>;
const unknownReasonKeys = {
  mutation_unresolved: "remote.unknownReasons.mutationUnresolved",
  read_unavailable: "remote.unknownReasons.readUnavailable",
  scope_mismatch: "remote.unknownReasons.scopeMismatchCampaign",
  lead_not_visible: "remote.unknownReasons.leadNotVisible",
  member_unresolved: "remote.unknownReasons.memberUnresolved",
} as const satisfies Record<LinkedInControlUnknownReason, string>;
const operatorReasonKeys = {
  participation_unresolved: "remote.operatorReasons.participationUnresolved",
  stage_resource_unknown: "remote.operatorReasons.stageResourceUnknown",
  provider_not_found: "remote.operatorReasons.providerNotFound",
  provider_rejected: "remote.operatorReasons.providerRejected",
  unauthorized_exhausted: "remote.operatorReasons.unauthorizedExhausted",
  spec_unbuildable: "remote.operatorReasons.specUnbuildable",
  contradiction_exhausted: "remote.operatorReasons.contradictionExhausted",
  unknown_exhausted: "remote.operatorReasons.unknownExhausted",
} as const satisfies Record<LinkedInControlOperatorReason, string>;
const resumeErrorKeys = {
  invalid: "resume.errors.invalid",
  forbidden: "resume.errors.forbidden",
  not_found: "resume.errors.notFound",
  conflict: "resume.errors.conflict",
  not_resumable: "resume.errors.notResumable",
  controls_in_flight: "resume.errors.controlsInFlight",
  review_stale: "resume.errors.reviewStale",
  incomplete: "resume.errors.incomplete",
  unavailable: "resume.errors.unavailable",
} as const;
const resumeBlockedKeys = {
  pending_intents: "resume.blockedPending",
  in_flight: "resume.blockedInFlight",
  review_unavailable: "resume.blockedUnavailable",
} as const;
const refreshableResumeErrors = new Set([
  "conflict",
  "controls_in_flight",
  "review_stale",
]);

type StatusText = (
  item: Pick<
    LinkedInControlExecutionItem,
    "operation" | "progress" | "unknownReason" | "operatorReason"
  >,
) => string;
/** Every label is text; colour never carries the control state. */
function useControlStatusText(): StatusText {
  const t = useTranslations("Product.Outreach.linkedinControls");
  return (item) => {
    if (item.progress === "unknown") {
      const reason =
        item.unknownReason === "scope_mismatch" &&
        item.operation === "stop_lead"
          ? t("remote.unknownReasons.scopeMismatchLead")
          : item.unknownReason
            ? t(unknownReasonKeys[item.unknownReason])
            : "";
      return t("remote.progress.unknown", { reason });
    }
    if (item.progress === "needs_review")
      return t("remote.progress.needsReview", {
        reason: item.operatorReason
          ? t(operatorReasonKeys[item.operatorReason])
          : "",
      });
    return t(progressKeys[item.progress]);
  };
}
type Entry = Readonly<{ key: string; text: string }>;
/** Neither stages nor candidate stops carry a user-meaningful label in this
 * read, so stages are not numbered and candidate stops group by shown
 * status; each candidate's own row in Members repeats it. */
function stageEntries(
  items: readonly LinkedInControlExecutionItem[],
  statusText: StatusText,
  format: (status: string) => string,
): Entry[] {
  return items
    .filter((item) => item.operation === "pause_campaign")
    .map((item) => ({ key: item.executionId, text: format(statusText(item)) }));
}
function candidateGroups(
  items: readonly LinkedInControlExecutionItem[],
  summarized: readonly Readonly<{
    progress: "observed_paused" | "observed_inactive" | "no_remote_resource";
    count: number;
  }>[],
  statusText: StatusText,
  format: (group: Readonly<{ count: number; status: string }>) => string,
): Entry[] {
  const groups = new Map<string, number>();
  const add = (status: string, count: number) =>
    groups.set(status, (groups.get(status) ?? 0) + count);
  for (const item of items)
    if (item.operation === "stop_lead") add(statusText(item), 1);
  for (const group of summarized)
    if (group.count > 0)
      add(
        statusText({
          operation: "stop_lead",
          progress: group.progress,
          unknownReason: null,
          operatorReason: null,
        }),
        group.count,
      );
  return Array.from(groups, ([status, count]) => ({
    key: status,
    text: format({ count, status }),
  }));
}
function summarizedGroups(
  stops: Readonly<{
    observedPaused: number;
    observedInactive: number;
    noRemoteResource: number;
  }>,
) {
  return [
    { progress: "observed_paused", count: stops.observedPaused },
    { progress: "observed_inactive", count: stops.observedInactive },
    { progress: "no_remote_resource", count: stops.noRemoteResource },
  ] as const;
}
function ControlStateList({
  label,
  entries,
}: {
  label: string;
  entries: readonly Entry[];
}) {
  return entries.length === 0 ? null : (
    <div className="min-w-0 space-y-1">
      <p className="type-label">{label}</p>
      <ul className="min-w-0 list-disc space-y-1 ps-5 text-sm break-words">
        {entries.map((entry) => (
          <li key={entry.key}>{entry.text}</li>
        ))}
      </ul>
    </div>
  );
}
function LinkedInRemoteControlState({
  data,
}: {
  data: Extract<LinkedInControlData, { status: "ready" }>["view"]["executions"];
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const statusText = useControlStatusText();
  const headingId = useId();
  let body: ReactNode;
  if (data.status !== "ready")
    body = (
      <p role="status" className="text-sm text-muted-foreground">
        {t("remote.unavailable")}
      </p>
    );
  else {
    const stages = stageEntries(data.items, statusText, (status) =>
      t("remote.stageStatus", { status }),
    );
    const candidates = candidateGroups(
      data.items,
      summarizedGroups(data.summarizedStops),
      statusText,
      (group) => t("remote.candidateGroup", group),
    );
    body = (
      <>
        {data.pendingPauseIntentCount > 0 ? (
          <p className="text-sm">
            {t("remote.pendingPauseIntents", {
              count: data.pendingPauseIntentCount,
            })}
          </p>
        ) : null}
        {stages.length === 0 &&
        candidates.length === 0 &&
        data.pendingPauseIntentCount === 0 ? (
          <p className="text-sm text-muted-foreground">{t("remote.empty")}</p>
        ) : null}
        <ControlStateList label={t("remote.stagesLabel")} entries={stages} />
        <ControlStateList
          label={t("remote.candidatesLabel")}
          entries={candidates}
        />
      </>
    );
  }
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-2 pt-2">
      <h4 id={headingId} className="type-label">
        {t("remote.title")}
      </h4>
      <p className="text-sm text-muted-foreground">{t("remote.description")}</p>
      {body}
    </section>
  );
}
type ResumeSubmission = Readonly<{
  result: LinkedInResumeActionState;
  submittedFor: string | null;
}>;
const initialResumeSubmission: ResumeSubmission = {
  result: idleLinkedInResumeState,
  submittedFor: null,
};
function ResumeDialog({
  roleId,
  generation,
  reviewFingerprint,
  reviewItems,
  summarizedInactiveStops,
  onResumed,
}: {
  roleId: string;
  generation: number;
  reviewFingerprint: string;
  reviewItems: readonly LinkedInControlExecutionItem[];
  summarizedInactiveStops: number;
  onResumed: (generation: number) => void;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const statusText = useControlStatusText();
  const router = useRouter();
  const checkboxId = useId();
  const hintId = useId();
  const reviewKey = `${generation}:${reviewFingerprint}`;
  const [open, setOpen] = useState(false);
  const [reviewedFor, setReviewedFor] = useState<string | null>(null);
  const reviewed = reviewedFor === reviewKey;
  // One idempotency key per reviewed state: a retry of the same review
  // replays, while a refreshed review is a new command.
  const keys = useRef(new Map<string, string>());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const refreshRequested = useRef(false);
  const [state, action, pending] = useActionState(
    async (previous: ResumeSubmission, form: FormData) => {
      const submittedFor = `${String(form.get("expectedGeneration"))}:${String(form.get("reviewFingerprint"))}`;
      let key = keys.current.get(submittedFor);
      if (key === undefined) {
        key = crypto.randomUUID();
        keys.current.set(submittedFor, key);
      }
      form.set("idempotencyKey", key);
      const result = await resumeLinkedInRoleAction(previous.result, form);
      if (result.status === "success") {
        setOpen(false);
        onResumed(result.generation);
      }
      return { result, submittedFor };
    },
    initialResumeSubmission,
  );
  useEffect(() => {
    if (!refreshRequested.current) return;
    refreshRequested.current = false;
    headingRef.current?.focus();
  }, [reviewKey]);
  const error =
    state.result.status === "error" && state.submittedFor === reviewKey
      ? state.result.code
      : null;
  const stages = stageEntries(reviewItems, statusText, (status) =>
    t("remote.stageStatus", { status }),
  );
  const candidates = candidateGroups(
    reviewItems,
    [{ progress: "observed_inactive", count: summarizedInactiveStops }],
    statusText,
    (group) => t("remote.candidateGroup", group),
  );
  const notConfirmedPaused = reviewItems.some(
    (item) => item.progress !== "observed_inactive",
  );
  const confirmText = t(pending ? "resume.pending" : "resume.confirm");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button type="button" size="sm" variant="outline" />}
      >
        {t("resume.trigger")}
      </DialogTrigger>
      <DialogContent
        closeDisabled={pending}
        closeLabel={t("close")}
        aria-busy={pending}
        className="sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t("resume.title")}</DialogTitle>
          <DialogDescription>{t("resume.description")}</DialogDescription>
        </DialogHeader>
        {error !== null ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription className="space-y-2">
              <p>{t(resumeErrorKeys[error])}</p>
              {refreshableResumeErrors.has(error) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    refreshRequested.current = true;
                    router.refresh();
                  }}
                >
                  {t("resume.refresh")}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        <section className="min-w-0 space-y-2">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="type-label focus-visible:outline focus-visible:outline-offset-2"
          >
            {t("resume.reviewHeading")}
          </h3>
          {stages.length === 0 && candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("resume.noReviewItems")}
            </p>
          ) : (
            <>
              {notConfirmedPaused ? (
                <p className="text-sm">{t("resume.notConfirmedPaused")}</p>
              ) : null}
              <ControlStateList
                label={t("remote.stagesLabel")}
                entries={stages}
              />
              <ControlStateList
                label={t("remote.candidatesLabel")}
                entries={candidates}
              />
              {candidates.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("resume.reviewCandidatesHint")}
                </p>
              ) : null}
            </>
          )}
        </section>
        <form action={action} aria-busy={pending} data-outreach-mutation>
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="expectedGeneration" value={generation} />
          <input
            type="hidden"
            name="reviewFingerprint"
            value={reviewFingerprint}
          />
          {reviewed ? (
            <input type="hidden" name="reviewed" value="true" />
          ) : null}
          <div className="flex min-w-0 items-start gap-2 pb-4">
            <Checkbox
              id={checkboxId}
              checked={reviewed}
              disabled={pending}
              onCheckedChange={(checked) =>
                setReviewedFor(checked ? reviewKey : null)
              }
            />
            <label
              htmlFor={checkboxId}
              className="min-w-0 type-control break-words"
            >
              {t("resume.confirmLabel")}
            </label>
          </div>
          {reviewed ? null : (
            <p id={hintId} className="pb-4 text-sm text-muted-foreground">
              {t("resume.confirmHint")}
            </p>
          )}
          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" />}
              disabled={pending}
            >
              {t("cancel")}
            </DialogClose>
            <Button
              type="submit"
              disabled={pending || !reviewed}
              aria-describedby={reviewed ? undefined : hintId}
            >
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {confirmText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function ResumeControl({
  roleId,
  data,
  onResumed,
}: {
  roleId: string;
  data: LinkedInControlData;
  onResumed: (generation: number) => void;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const reasonId = useId();
  const availability = linkedInResumeAvailability(data);
  if (availability.kind === "hidden") return null;
  if (availability.kind === "blocked") {
    const blockedText = t(resumeBlockedKeys[availability.reason]);
    return (
      <div className="min-w-0 space-y-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled
          aria-describedby={reasonId}
        >
          {t("resume.trigger")}
        </Button>
        <p id={reasonId} className="text-sm text-muted-foreground">
          {blockedText}
        </p>
      </div>
    );
  }
  return (
    <ResumeDialog
      roleId={roleId}
      generation={availability.generation}
      reviewFingerprint={availability.reviewFingerprint}
      reviewItems={availability.reviewItems}
      summarizedInactiveStops={availability.summarizedInactiveStops}
      onResumed={onResumed}
    />
  );
}
const EnrollmentControlStates = createContext<
  ReadonlyMap<string, readonly LinkedInControlExecutionItem[]>
>(new Map());
/** Shares the role's HeyReach stop results with the Members rows. */
export function LinkedInEnrollmentControlStates({
  items,
  children,
}: {
  items: readonly LinkedInControlExecutionItem[];
  children: ReactNode;
}) {
  const byEnrollment = useMemo(() => {
    const map = new Map<string, LinkedInControlExecutionItem[]>();
    for (const item of items)
      if (item.enrollmentId !== null)
        map.set(item.enrollmentId, [
          ...(map.get(item.enrollmentId) ?? []),
          item,
        ]);
    return map;
  }, [items]);
  return (
    <EnrollmentControlStates value={byEnrollment}>
      {children}
    </EnrollmentControlStates>
  );
}
function LinkedInEnrollmentRemoteState({
  enrollmentId,
}: {
  enrollmentId: string;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const statusText = useControlStatusText();
  const items = useContext(EnrollmentControlStates).get(enrollmentId) ?? [];
  const statuses = Array.from(new Set(items.map(statusText)));
  if (statuses.length === 0) return null;
  return (
    <ul className="min-w-0 space-y-1 text-sm break-words text-muted-foreground">
      {statuses.map((status) => (
        <li key={status}>{t("remote.enrollment", { status })}</li>
      ))}
    </ul>
  );
}
function ControlDialog({ target }: { target: Target }) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const [open, setOpen] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState(
    async (previous: LinkedInControlActionState, form: FormData) => {
      const result = await (
        target.kind === "pause"
          ? pauseLinkedInRoleAction
          : stopLinkedInEnrollmentAction
      )(previous, form);
      if (result.status === "success") setOpen(false);
      return result;
    },
    idleLinkedInControlState,
  );
  useEffect(() => {
    if (state.status === "success") statusRef.current?.focus();
  }, [state]);
  const allowed =
    target.kind === "pause"
      ? target.available
      : ["pending", "active", "paused"].includes(target.status);
  const stopping = target.kind === "stop" && target.status === "stopping";
  const pauseTarget = target.kind === "pause";
  const resultText =
    state.status === "success"
      ? t(
          state.outcome === "stopped"
            ? "stopped"
            : state.outcome === "stopping"
              ? "stopRequested"
              : "pauseRequested",
        )
      : stopping
        ? t("stopRequested")
        : pauseTarget
          ? t("pauseRequested")
          : t("noAction");
  const triggerText = t(pauseTarget ? "pauseTrigger" : "stopTrigger");
  const titleText = pauseTarget
    ? t("pauseTitle")
    : t("stopTitle", { name: target.candidateName });
  const descriptionText = t(
    pauseTarget ? "pauseDescription" : "stopDescription",
  );
  const submitText = t(
    pending ? "pending" : pauseTarget ? "pauseConfirm" : "stopConfirm",
  );
  if (state.status === "success" || !allowed)
    return (
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm text-muted-foreground focus-visible:outline focus-visible:outline-offset-2"
      >
        {resultText}
      </p>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button type="button" size="sm" variant="outline" />}
      >
        {triggerText}
      </DialogTrigger>
      <DialogContent
        closeDisabled={pending}
        closeLabel={t("close")}
        aria-busy={pending}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{titleText}</DialogTitle>
          <DialogDescription>{descriptionText}</DialogDescription>
        </DialogHeader>
        {state.status === "error" ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t(errorKeys[state.code])}</AlertDescription>
          </Alert>
        ) : null}
        <form action={action} aria-busy={pending} data-outreach-mutation>
          <input type="hidden" name="roleId" value={target.roleId} />
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          {pauseTarget ? (
            <input
              type="hidden"
              name="expectedGeneration"
              value={target.generation}
            />
          ) : (
            <>
              <input
                type="hidden"
                name="enrollmentId"
                value={target.enrollmentId}
              />
              <input
                type="hidden"
                name="expectedStatus"
                value={target.status}
              />
            </>
          )}
          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" />}
              disabled={pending}
            >
              {t("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending} variant="destructive">
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {submitText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function ActivateControl({
  roleId,
  context,
}: {
  roleId: string;
  context: LinkedInActivationContext | null;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const [open, setOpen] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState(
    async (previous: LinkedInActivateActionState, form: FormData) => {
      const result = await activateLinkedInRoleAction(previous, form);
      if (result.status === "success") setOpen(false);
      return result;
    },
    idleLinkedInActivateState,
  );
  useEffect(() => {
    if (state.status === "success") statusRef.current?.focus();
  }, [state]);
  const confirmText = pending ? t("pending") : t("activate.confirm");
  if (state.status === "success")
    return (
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm text-muted-foreground focus-visible:outline focus-visible:outline-offset-2"
      >
        {t("activate.activated")}
      </p>
    );
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{t("notActivated")}</p>
      {context === null ? (
        <p className="text-sm text-muted-foreground">
          {t("activate.needsReview")}
        </p>
      ) : (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!pending) setOpen(next);
          }}
        >
          <DialogTrigger render={<Button type="button" size="sm" />}>
            {t("activate.trigger")}
          </DialogTrigger>
          <DialogContent
            closeDisabled={pending}
            closeLabel={t("close")}
            aria-busy={pending}
            className="sm:max-w-md"
          >
            <DialogHeader>
              <DialogTitle>{t("activate.title")}</DialogTitle>
              <DialogDescription>{t("activate.description")}</DialogDescription>
            </DialogHeader>
            {state.status === "error" ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>
                  {t(activateErrorKeys[state.code])}
                </AlertDescription>
              </Alert>
            ) : null}
            <form action={action} aria-busy={pending} data-outreach-mutation>
              <input type="hidden" name="roleId" value={roleId} />
              <input type="hidden" name="versionId" value={context.versionId} />
              <input
                type="hidden"
                name="senderContextId"
                value={context.senderContextId}
              />
              <input
                type="hidden"
                name="lockVersion"
                value={context.lockVersion}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={idempotencyKey}
              />
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                  disabled={pending}
                >
                  {t("cancel")}
                </DialogClose>
                <Button type="submit" disabled={pending}>
                  {pending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin motion-reduce:animate-none"
                      data-icon="inline-start"
                    />
                  ) : null}
                  {confirmText}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
export function LinkedInRoleControls({
  roleId,
  data,
  activation,
}: {
  roleId: string;
  data: LinkedInControlData;
  activation: LinkedInActivationContext | null;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const [resumedGeneration, setResumedGeneration] = useState<number | null>(
    null,
  );
  const resumedRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (resumedGeneration !== null) resumedRef.current?.focus();
  }, [resumedGeneration]);
  // A later pause raises the generation past the resumed one and retires the
  // confirmation; until the refreshed read lands it stays visible.
  const resumed =
    resumedGeneration !== null &&
    data.status === "ready" &&
    data.view.generation !== null &&
    data.view.generation <= resumedGeneration;
  const content =
    data.status !== "ready" ? (
      <Alert role="status">
        <AlertDescription>{t("unavailable")}</AlertDescription>
      </Alert>
    ) : data.view.generation === null ? (
      <ActivateControl roleId={roleId} context={activation} />
    ) : !data.view.enabled && data.view.pauseKind === null ? (
      <p className="text-sm text-muted-foreground">{t("notActivated")}</p>
    ) : data.view.pauseKind === "role_archived" ? (
      <>
        <p role="status" className="text-sm text-muted-foreground">
          {t("roleInactive")}
        </p>
        <LinkedInRemoteControlState data={data.view.executions} />
      </>
    ) : (
      <>
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <ControlDialog
            key={`${roleId}:${data.view.generation}:${data.view.pauseKind ?? "running"}:${resumedGeneration ?? "loaded"}`}
            target={{
              kind: "pause",
              roleId,
              generation: data.view.generation,
              available: data.view.enabled && data.view.pauseKind === null,
            }}
          />
          {resumed ? null : (
            <ResumeControl
              roleId={roleId}
              data={data}
              onResumed={setResumedGeneration}
            />
          )}
        </div>
        {resumed ? (
          <p
            ref={resumedRef}
            role="status"
            tabIndex={-1}
            className="text-sm text-muted-foreground focus-visible:outline focus-visible:outline-offset-2"
          >
            {t("resume.resumed")}
          </p>
        ) : null}
        <LinkedInRemoteControlState data={data.view.executions} />
      </>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t("title")}</h3>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">{content}</CardContent>
    </Card>
  );
}
export function LinkedInEnrollmentStop({
  roleId,
  candidateName,
  enrollmentId,
  status,
}: {
  roleId: string;
  candidateName: string;
  enrollmentId: string;
  status: SendingEnrollmentStatus;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <ControlDialog
        key={enrollmentId}
        target={{ kind: "stop", roleId, candidateName, enrollmentId, status }}
      />
      <LinkedInEnrollmentRemoteState enrollmentId={enrollmentId} />
    </div>
  );
}
