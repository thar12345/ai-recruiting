"use client";

import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { useTranslations } from "next-intl";

import {
  idleAutonomousSourcingCompanyActionState,
  type AutonomousSourcingCompanyActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-company-action-state";
import {
  pinAutonomousSourcingCompanyAction,
  removeAutonomousSourcingCompanyAction,
  restoreAutonomousSourcingCompanyAction,
} from "@/features/autonomous-sourcing/autonomous-sourcing-company-actions";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import {
  idleAutonomousSourcingExclusionActionState,
  type AutonomousSourcingExclusionActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-exclusion-action-state";
import {
  excludeListedCompanyAction,
  excludeNamedCompanyAction,
  liftExclusionAction,
} from "@/features/autonomous-sourcing/autonomous-sourcing-exclusion-actions";
import type { AutonomousSourcingExclusionView } from "@/features/autonomous-sourcing/autonomous-sourcing-exclusions-state";
import { cn } from "@/lib/utils";

export type AutonomousSourcingCompanyIntent =
  "pin" | "unpin" | "remove" | "restore";

/** What the typed form sends: the three fields as the Member wrote them. */
export type AutonomousSourcingNamedExclusionFields = Readonly<{
  displayName: string;
  website: string;
  note: string;
}>;

type Edits = Readonly<{
  /** True while a change is on its way, so the menus wait for it. */
  pending: boolean;
  /** The id of the one status sentence, so a field can point at it. */
  statusId: string;
  /** The field the last refused exclusion was about, until the next change. */
  invalidField: "displayName" | "website" | null;
  submit: (
    company: AutonomousSourcingListedCompanyView,
    intent: AutonomousSourcingCompanyIntent,
  ) => void;
  excludeListed: (
    company: AutonomousSourcingListedCompanyView,
    note: string,
  ) => void;
  /** Calls `onStored` once the list holds the exclusion, so the form can reset. */
  excludeNamed: (
    fields: AutonomousSourcingNamedExclusionFields,
    onStored: () => void,
  ) => void;
  lift: (exclusion: AutonomousSourcingExclusionView) => void;
}>;

const EditsContext = createContext<Edits | null>(null);

export function useAutonomousSourcingCompanyEdits(): Edits {
  const edits = useContext(EditsContext);
  if (edits === null) {
    throw new Error("Company edits are only available inside their provider.");
  }
  return edits;
}

type Said = Readonly<{ failed: boolean; sentence: string }>;

/**
 * Carries the edits of a company and the changes to the Role's exclusion list, and
 * the one status region that says what the last of them did. Each change holds one
 * idempotency key for as long as its answer is unknown, so pressing the same menu
 * item again after a failure repeats the request instead of making a new one; a
 * definite answer, or a list that has moved on to a new lock version, starts a new
 * key.
 */
export function AutonomousSourcingCompanyEdits({
  children,
  roleId,
}: Readonly<{ children: ReactNode; roleId: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.edits");
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<Said | null>(null);
  const [invalidField, setInvalidField] = useState<
    "displayName" | "website" | null
  >(null);
  const statusId = useId();
  const keys = useRef(new Map<string, string>());

  function keyFor(intentId: string): string {
    const key = keys.current.get(intentId) ?? crypto.randomUUID();
    keys.current.set(intentId, key);
    return key;
  }

  function submit(
    company: AutonomousSourcingListedCompanyView,
    intent: AutonomousSourcingCompanyIntent,
  ) {
    const intentId = `${company.targetCompanyId}:${intent}:${company.lockVersion}`;
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("targetCompanyId", company.targetCompanyId);
    formData.set("expectedLockVersion", String(company.lockVersion));
    formData.set("idempotencyKey", keyFor(intentId));
    if (intent === "pin" || intent === "unpin") {
      formData.set("pinned", String(intent === "pin"));
    }
    const action =
      intent === "remove"
        ? removeAutonomousSourcingCompanyAction
        : intent === "restore"
          ? restoreAutonomousSourcingCompanyAction
          : pinAutonomousSourcingCompanyAction;
    setInvalidField(null);
    startTransition(async () => {
      let state: AutonomousSourcingCompanyActionState;
      try {
        state = await action(
          idleAutonomousSourcingCompanyActionState,
          formData,
        );
      } catch {
        state = { code: "unavailable", status: "error" };
      }
      if (state.status === "idle") return;
      if (state.status === "success" || state.code !== "unavailable") {
        keys.current.delete(intentId);
      }
      setSaid(
        state.status === "error"
          ? { failed: true, sentence: t(`errors.${state.code}`) }
          : {
              failed: false,
              sentence:
                state.edit === "removed" && state.cancelledSearchCount > 0
                  ? t("removedCancelled", { company: company.name })
                  : t(state.edit, { company: company.name }),
            },
      );
    });
  }

  /** Runs one exclusion action and words its answer; resolves whether it was stored. */
  async function runExclusion(
    intentId: string,
    company: string,
    formData: FormData,
    action: (
      state: AutonomousSourcingExclusionActionState,
      formData: FormData,
    ) => Promise<AutonomousSourcingExclusionActionState>,
  ): Promise<boolean> {
    let state: AutonomousSourcingExclusionActionState;
    try {
      state = await action(
        idleAutonomousSourcingExclusionActionState,
        formData,
      );
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    if (state.status === "idle") return false;
    if (state.status === "success" || state.code !== "unavailable") {
      keys.current.delete(intentId);
    }
    if (state.status === "error") {
      setInvalidField(
        state.code === "name_invalid"
          ? "displayName"
          : state.code === "website_invalid"
            ? "website"
            : null,
      );
      setSaid({ failed: true, sentence: t(`errors.${state.code}`) });
      return false;
    }
    setInvalidField(null);
    setSaid({
      failed: false,
      sentence:
        state.edit === "lifted"
          ? t("lifted", { company })
          : t(
              state.cancelledSearchCount > 0 ? "excludedCancelled" : "excluded",
              {
                cancelled: state.cancelledSearchCount,
                company,
                matched: state.matchedCount,
              },
            ),
    });
    return true;
  }

  function excludeListed(
    company: AutonomousSourcingListedCompanyView,
    note: string,
  ) {
    const intentId = `exclude:${company.targetCompanyId}:${note}`;
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("targetCompanyId", company.targetCompanyId);
    formData.set("note", note);
    formData.set("idempotencyKey", keyFor(intentId));
    setInvalidField(null);
    startTransition(async () => {
      await runExclusion(
        intentId,
        company.name,
        formData,
        excludeListedCompanyAction,
      );
    });
  }

  function excludeNamed(
    fields: AutonomousSourcingNamedExclusionFields,
    onStored: () => void,
  ) {
    const intentId = `named:${fields.displayName}|${fields.website}|${fields.note}`;
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("displayName", fields.displayName);
    formData.set("website", fields.website);
    formData.set("note", fields.note);
    formData.set("idempotencyKey", keyFor(intentId));
    startTransition(async () => {
      const stored = await runExclusion(
        intentId,
        fields.displayName.trim(),
        formData,
        excludeNamedCompanyAction,
      );
      if (stored) onStored();
    });
  }

  function lift(exclusion: AutonomousSourcingExclusionView) {
    const intentId = `lift:${exclusion.exclusionId}:${exclusion.lockVersion}`;
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("exclusionId", exclusion.exclusionId);
    formData.set("expectedLockVersion", String(exclusion.lockVersion));
    formData.set("idempotencyKey", keyFor(intentId));
    setInvalidField(null);
    startTransition(async () => {
      await runExclusion(
        intentId,
        exclusion.displayName,
        formData,
        liftExclusionAction,
      );
    });
  }

  return (
    <EditsContext.Provider
      value={{
        excludeListed,
        excludeNamed,
        invalidField,
        lift,
        pending,
        statusId,
        submit,
      }}
    >
      <div className="flex flex-col gap-4">
        <div role="status">
          {said === null ? null : (
            <p
              className={cn("type-body", {
                "text-destructive": said.failed,
                "text-muted-foreground": !said.failed,
              })}
              id={statusId}
            >
              {said.sentence}
            </p>
          )}
        </div>
        {children}
      </div>
    </EditsContext.Provider>
  );
}
