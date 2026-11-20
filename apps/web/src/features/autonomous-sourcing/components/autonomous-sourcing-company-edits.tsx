"use client";

import {
  createContext,
  useContext,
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
import { cn } from "@/lib/utils";

export type AutonomousSourcingCompanyIntent =
  "pin" | "unpin" | "remove" | "restore";

type Edits = Readonly<{
  /** True while an edit is on its way, so the menus wait for it. */
  pending: boolean;
  submit: (
    company: AutonomousSourcingListedCompanyView,
    intent: AutonomousSourcingCompanyIntent,
  ) => void;
}>;

const EditsContext = createContext<Edits | null>(null);

export function useAutonomousSourcingCompanyEdits(): Edits {
  const edits = useContext(EditsContext);
  if (edits === null) {
    throw new Error("Company edits are only available inside their provider.");
  }
  return edits;
}

type Said = Readonly<{
  failed: boolean;
  state: Exclude<AutonomousSourcingCompanyActionState, { status: "idle" }>;
  company: string;
}>;

/**
 * Carries the three edits of a company to its Role's list, and the one status
 * region that says what the last of them did. Each intent holds one idempotency
 * key for as long as its answer is unknown, so pressing the same menu item again
 * after a failure repeats the request instead of making a new one; a definite
 * answer, or a list that has moved on to a new lock version, starts a new key.
 */
export function AutonomousSourcingCompanyEdits({
  children,
  roleId,
}: Readonly<{ children: ReactNode; roleId: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.edits");
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<Said | null>(null);
  const keys = useRef(new Map<string, string>());

  function submit(
    company: AutonomousSourcingListedCompanyView,
    intent: AutonomousSourcingCompanyIntent,
  ) {
    const intentId = `${company.targetCompanyId}:${intent}:${company.lockVersion}`;
    const key = keys.current.get(intentId) ?? crypto.randomUUID();
    keys.current.set(intentId, key);
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("targetCompanyId", company.targetCompanyId);
    formData.set("expectedLockVersion", String(company.lockVersion));
    formData.set("idempotencyKey", key);
    if (intent === "pin" || intent === "unpin") {
      formData.set("pinned", String(intent === "pin"));
    }
    const action =
      intent === "remove"
        ? removeAutonomousSourcingCompanyAction
        : intent === "restore"
          ? restoreAutonomousSourcingCompanyAction
          : pinAutonomousSourcingCompanyAction;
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
      setSaid({
        company: company.name,
        failed: state.status === "error",
        state,
      });
    });
  }

  const sentence =
    said === null
      ? null
      : said.state.status === "error"
        ? t(`errors.${said.state.code}`)
        : said.state.edit === "removed" && said.state.cancelledSearchCount > 0
          ? t("removedCancelled", { company: said.company })
          : t(said.state.edit, { company: said.company });

  return (
    <EditsContext.Provider value={{ pending, submit }}>
      <div className="flex flex-col gap-4">
        <div role="status">
          {sentence === null ? null : (
            <p
              className={cn("type-body", {
                "text-destructive": said?.failed === true,
                "text-muted-foreground": said?.failed !== true,
              })}
            >
              {sentence}
            </p>
          )}
        </div>
        {children}
      </div>
    </EditsContext.Provider>
  );
}
