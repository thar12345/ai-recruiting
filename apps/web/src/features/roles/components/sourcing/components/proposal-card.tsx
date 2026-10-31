"use client";

import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, LoaderCircleIcon } from "lucide-react";

import type { SourcingChatTurnComponent } from "@provena/application";
import { sourcingRunDefaultCostCapMicroUsd } from "@provena/contracts";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  idleSourcingProposalApproveActionState,
  type SourcingProposalActivationFailureReason,
  type SourcingProposalApproveActionErrorCode,
  type SourcingProposalApproveActionState,
} from "@/features/roles/sourcing-action-state";
import { approveSourcingProposalAction } from "@/features/roles/sourcing-actions";
import type {
  SourcingActivationView,
  SourcingProposalState,
} from "@/features/roles/sourcing-view-model";

import {
  RoleTimeZoneField,
  useSuggestedTimeZone,
} from "../role-time-zone-field";
import { useSourcingPollHold } from "../sourcing-status-poller";
import { RequestChangesInput } from "./request-changes-input";

export type ProposalBlockedBy = "answering" | "otherChat" | "searching";

type ProposalComponent = Extract<
  SourcingChatTurnComponent,
  { kind: "proposal" }
>;

const blockedKeys = {
  answering: "components.proposal.blocked.answering",
  otherChat: "components.proposal.blocked.otherChat",
  searching: "components.proposal.blocked.searching",
} as const satisfies Record<ProposalBlockedBy, string>;

const approveErrorKeys = {
  "company-inactive": "components.proposal.errors.companyInactive",
  "role-changed": "components.proposal.errors.roleChanged",
  "search-not-started": "components.proposal.errors.searchNotStarted",
  "turn-in-flight": "components.proposal.errors.turnInFlight",
  "invalid-request": "components.proposal.errors.invalidRequest",
  "not-current-version": "components.proposal.errors.notCurrentVersion",
  "not-found": "components.proposal.errors.notFound",
  "other-thread-run-active": "components.proposal.errors.otherThreadRunActive",
  "plan-missing": "components.proposal.errors.planMissing",
  "role-brain-not-approved": "components.proposal.errors.roleBrainNotApproved",
  "role-locked": "components.proposal.errors.roleLocked",
  "run-active": "components.proposal.errors.runActive",
  unavailable: "components.proposal.errors.unavailable",
} as const satisfies Record<SourcingProposalApproveActionErrorCode, string>;

const activationFailureKeys = {
  "company-inactive":
    "components.proposal.errors.activationFailed.companyInactive",
  conflict: "components.proposal.errors.activationFailed.conflict",
  "role-brain-not-approved":
    "components.proposal.errors.activationFailed.roleBrainNotApproved",
  "role-inactive": "components.proposal.errors.activationFailed.roleInactive",
  "strategy-not-approved":
    "components.proposal.errors.activationFailed.strategyNotApproved",
  "time-zone-missing":
    "components.proposal.errors.activationFailed.timeZoneMissing",
} as const satisfies Record<SourcingProposalActivationFailureReason, string>;

type Segment = Readonly<{ added: boolean; text: string }>;

/** `promptText` cut at the agent's `additions`, which are UTF-16 ranges. The
 * contract already guarantees they are ordered, in range and apart. */
function segmentsOf(
  promptText: string,
  additions: ProposalComponent["additions"],
): readonly Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const addition of additions) {
    if (addition.start > cursor) {
      segments.push({
        added: false,
        text: promptText.slice(cursor, addition.start),
      });
    }
    segments.push({
      added: true,
      text: promptText.slice(addition.start, addition.end),
    });
    cursor = addition.end;
  }
  if (cursor < promptText.length) {
    segments.push({ added: false, text: promptText.slice(cursor) });
  }
  return segments;
}

/**
 * One proposal of the agent: the search it would run, in words, for the Member
 * to approve or change. The details the agent added to the Member's request are
 * underlined (an underline, not only a colour, carries it) and described to
 * assistive technology.
 *
 * Approve is one action that approves exactly this version, activates a draft
 * Role with the time zone the Member chose and starts the search, so the card
 * says a search will run and what it can cost. A refusal part of the way
 * through leaves the earlier steps stored; the card reads that from the page.
 */
export function ProposalCard({
  activation,
  component,
  lockVersion,
  number,
  onSend,
  readOnly,
  roleId,
  searchStartable,
  sendDisabled,
  blockedBy,
  state,
  threadId,
  versionId,
}: Readonly<{
  activation: SourcingActivationView;
  component: ProposalComponent;
  /** The strategy's lock version the page was drawn with. */
  lockVersion: string | null;
  number: number;
  /** Sends words as the Member, through the composer's path. */
  onSend: (message: string) => void;
  /** An archived or locked chat accepts no approval. */
  readOnly: boolean;
  roleId: string;
  /** True on an approved card whose version has no search: Start search. */
  searchStartable: boolean;
  sendDisabled: boolean;
  state: SourcingProposalState;
  /** What keeps the Member from approving right now: the agent is answering
   * the chat, or a search is running on the Role (this chat's or another's). */
  blockedBy: ProposalBlockedBy | null;
  threadId: string;
  /** The version the agent produced for this card; null only if it stored none. */
  versionId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const headingId = useId();
  const timeZoneId = useId();
  const timeZoneHelpId = useId();
  const requestButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const [requesting, setRequesting] = useState(false);
  const isDraft =
    activation.status === "ready" && activation.roleStatus === "draft";
  const suggestedTimeZone = useSuggestedTimeZone(
    activation.status === "ready" ? activation.timeZone : null,
  );
  // `undefined` is untouched: the suggestion shows until the Member picks.
  const [chosenTimeZone, setChosenTimeZone] = useState<
    string | null | undefined
  >(undefined);
  const timeZone =
    chosenTimeZone === undefined ? suggestedTimeZone : chosenTimeZone;

  const [approval, approveAction, isPending] = useActionState(
    (previous: SourcingProposalApproveActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return approveSourcingProposalAction(previous, formData);
    },
    idleSourcingProposalApproveActionState,
  );
  useSourcingPollHold(isPending);

  useEffect(() => {
    if (!requesting && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      requestButtonRef.current?.focus();
    }
  }, [requesting]);

  const segments = segmentsOf(component.promptText, component.additions);
  const costCap = sourcingRunDefaultCostCapMicroUsd / 1_000_000;
  const activationReady = activation.status === "ready";
  const needsTimeZone =
    isDraft && (timeZone === null || timeZone.trim() === "");
  const approveBlocked =
    versionId === null ||
    lockVersion === null ||
    !activationReady ||
    needsTimeZone ||
    readOnly ||
    blockedBy !== null;
  const offersSearch =
    state === "pending" ||
    state === "stale" ||
    (state === "approved" && searchStartable && !readOnly);
  const muted = state === "superseded" || state === "stale";

  const reason: ReactNode =
    state === "superseded"
      ? t("components.proposal.superseded")
      : state === "stale"
        ? t("components.proposal.stale")
        : state === "approved" && searchStartable && !readOnly
          ? t("components.proposal.notStarted")
          : offersSearch && readOnly
            ? t("components.proposal.readOnly")
            : offersSearch && !activationReady
              ? t("components.proposal.activationUnavailable")
              : offersSearch && blockedBy !== null
                ? t(blockedKeys[blockedBy])
                : null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      data-proposal-state={state}
    >
      <h2 className="type-label font-semibold" id={headingId}>
        {t("components.proposal.heading")}
      </h2>
      <p
        className={
          muted
            ? "type-body break-words text-muted-foreground"
            : "type-body break-words"
        }
      >
        {segments.map((segment, index) =>
          segment.added ? (
            <span
              aria-description={t("components.proposal.additionDescription")}
              className="underline decoration-primary decoration-2 underline-offset-4"
              key={index}
            >
              {segment.text}
              <span className="sr-only">
                {t("components.proposal.additionMarker")}
              </span>
            </span>
          ) : (
            <span key={index}>{segment.text}</span>
          ),
        )}
      </p>

      {state === "pending" || (state === "approved" && offersSearch) ? (
        <div className="flex flex-col gap-1">
          {state === "pending" ? (
            <p className="type-caption text-muted-foreground">
              {t("components.proposal.note")}
            </p>
          ) : null}
          <p className="type-caption text-muted-foreground">
            {t("components.proposal.searchNote", { cap: costCap })}
          </p>
          {isDraft ? (
            <p className="type-caption text-muted-foreground">
              {t("components.proposal.activationNote")}
            </p>
          ) : null}
        </div>
      ) : null}

      {state === "approved" ? (
        <p className="flex items-center gap-1.5 type-label font-semibold text-success">
          <CheckIcon aria-hidden="true" className="size-4" />
          {t("components.proposal.approved")}
        </p>
      ) : null}

      {reason === null ? null : (
        <p className="type-caption text-muted-foreground">{reason}</p>
      )}

      {offersSearch ? (
        <form
          action={approveAction}
          className="flex flex-col gap-3"
          onKeyDown={(event) => {
            // Enter in the time zone field confirms a choice; it never approves.
            if (
              event.key === "Enter" &&
              event.target instanceof HTMLInputElement
            ) {
              event.preventDefault();
            }
          }}
        >
          <input name="roleId" type="hidden" value={roleId} />
          <input name="threadId" type="hidden" value={threadId} />
          <input name="versionId" type="hidden" value={versionId ?? ""} />
          <input name="lockVersion" type="hidden" value={lockVersion ?? ""} />
          <input
            name="roleLockVersion"
            type="hidden"
            value={
              isDraft && activation.status === "ready"
                ? activation.roleLockVersion
                : ""
            }
          />
          <input
            name="timeZone"
            type="hidden"
            value={isDraft ? (timeZone ?? "") : ""}
          />
          {state !== "stale" && isDraft && !readOnly ? (
            <RoleTimeZoneField
              describedById={timeZoneHelpId}
              disabled={isPending}
              id={timeZoneId}
              onValueChange={setChosenTimeZone}
              value={timeZone}
            />
          ) : null}
          {state !== "stale" && needsTimeZone && !readOnly ? (
            <p className="type-caption text-muted-foreground">
              {t("components.proposal.timeZoneRequired")}
            </p>
          ) : null}
          {requesting && state === "pending" ? null : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                aria-label={
                  state === "approved"
                    ? t("components.proposal.startSearchLabel", { number })
                    : t("components.proposal.approveLabel", { number })
                }
                className="min-h-11 w-full sm:w-auto lg:min-h-0"
                disabled={state === "stale" || approveBlocked || isPending}
                type="submit"
              >
                {isPending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                  />
                ) : null}
                {state === "approved"
                  ? isPending
                    ? t("components.proposal.starting")
                    : t("components.proposal.startSearch")
                  : isPending
                    ? t("components.proposal.approving")
                    : t("components.proposal.approve")}
              </Button>
              {state === "approved" ? null : (
                <Button
                  aria-label={t("components.proposal.requestChangesLabel", {
                    number,
                  })}
                  className="min-h-11 w-full sm:w-auto lg:min-h-0"
                  disabled={
                    state === "stale" || readOnly || sendDisabled || isPending
                  }
                  onClick={() => setRequesting(true)}
                  ref={requestButtonRef}
                  type="button"
                  variant="outline"
                >
                  {t("components.proposal.requestChanges")}
                </Button>
              )}
            </div>
          )}
        </form>
      ) : null}

      {requesting && state === "pending" ? (
        <RequestChangesInput
          disabled={sendDisabled}
          number={number}
          onCancel={() => {
            restoreFocusRef.current = true;
            setRequesting(false);
          }}
          onSubmit={(text) => {
            onSend(text);
            setRequesting(false);
          }}
        />
      ) : null}

      {approval.status === "error" ? (
        <Alert role="alert" variant="destructive">
          <AlertDescription>
            {approval.code === "activation-failed"
              ? t(activationFailureKeys[approval.reason])
              : t(approveErrorKeys[approval.code])}
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
