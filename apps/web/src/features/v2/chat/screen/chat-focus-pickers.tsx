"use client";

import { ChevronDownIcon } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";

import {
  sampleCompanies,
  type SampleCompanyId,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";
import { cn } from "@/lib/utils";

import { focusOnCompany, rolesOfCompany, type ChatFocus } from "./chat-focus";

type Picker = "company" | "role";

const focusClassName =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

function PickerButton({
  controls,
  disabled = false,
  expanded,
  label,
  onClick,
  ref,
  value,
}: Readonly<{
  controls: string;
  disabled?: boolean;
  expanded: boolean;
  label: string;
  onClick: () => void;
  ref: Ref<HTMLButtonElement>;
  value: string;
}>) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-9 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-v2-input bg-v2-surface px-3 type-v2-small hover:bg-v2-subtle disabled:cursor-default disabled:opacity-75",
        focusClassName,
      )}
    >
      <span className="shrink-0 text-v2-muted-foreground">{label}</span>
      <span className="min-w-0 truncate font-semibold">{value}</span>
      <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
    </button>
  );
}

function PickerChip({
  children,
  onClick,
  pressed,
}: Readonly<{ children: string; onClick: () => void; pressed: boolean }>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "min-h-10 max-w-full cursor-pointer truncate rounded-full border px-3.5 type-v2-body font-medium",
        focusClassName,
        pressed
          ? "border-transparent bg-v2-accent text-v2-accent-foreground"
          : "border-v2-input bg-v2-surface text-v2-foreground hover:bg-v2-subtle",
      )}
    >
      {children}
    </button>
  );
}

/**
 * The company and role the next question is asked about. Each is a button that
 * opens a row of choices under it, one row at a time. Choosing, or Escape,
 * closes the row and returns focus to its button.
 */
export function ChatFocusPickers({
  action,
  focus,
  onFocusChange,
}: Readonly<{
  /** Shown at the end of the row of buttons, such as the send button. */
  action: ReactNode;
  focus: ChatFocus;
  onFocusChange: (focus: ChatFocus) => void;
}>) {
  const t = useTranslations("V2.Chat.screen.composer");
  const rowId = useId();
  const [open, setOpen] = useState<Picker | null>(null);
  const companyButton = useRef<HTMLButtonElement>(null);
  const roleButton = useRef<HTMLButtonElement>(null);

  const company = sampleCompanies.find(({ id }) => id === focus.companyId);
  const roles = rolesOfCompany(focus.companyId);
  const role = roles.find(({ id }) => id === focus.roleId);

  function close(picker: Picker) {
    setOpen(null);
    (picker === "company" ? companyButton : roleButton).current?.focus();
  }

  function chooseCompany(companyId: SampleCompanyId) {
    onFocusChange(focusOnCompany(companyId));
    close("company");
  }

  function chooseRole(roleId: SampleRoleId) {
    onFocusChange({ companyId: focus.companyId, roleId });
    close("role");
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && open !== null) {
      event.stopPropagation();
      close(open);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PickerButton
          ref={companyButton}
          controls={`${rowId}-company`}
          expanded={open === "company"}
          label={t("company")}
          value={company?.name ?? ""}
          onClick={() => setOpen(open === "company" ? null : "company")}
        />
        <PickerButton
          ref={roleButton}
          controls={`${rowId}-role`}
          disabled={roles.length === 0}
          expanded={open === "role"}
          label={t("role")}
          value={role?.title ?? t("noRoles")}
          onClick={() => setOpen(open === "role" ? null : "role")}
        />
        <div className="ml-auto shrink-0">{action}</div>
      </div>
      <div
        id={`${rowId}-company`}
        role="group"
        aria-label={t("companyOptions")}
        hidden={open !== "company"}
        className="flex min-w-0 flex-wrap gap-2"
      >
        {sampleCompanies.map(({ id, name }) => (
          <PickerChip
            key={id}
            pressed={focus.companyId === id}
            onClick={() => chooseCompany(id)}
          >
            {name}
          </PickerChip>
        ))}
      </div>
      <div
        id={`${rowId}-role`}
        role="group"
        aria-label={t("roleOptions")}
        hidden={open !== "role"}
        className="flex min-w-0 flex-wrap gap-2"
      >
        {roles.map(({ id, title }) => (
          <PickerChip
            key={id}
            pressed={focus.roleId === id}
            onClick={() => chooseRole(id)}
          >
            {title}
          </PickerChip>
        ))}
      </div>
    </div>
  );
}
