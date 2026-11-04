"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon, XIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { acknowledgeBouncesAction } from "../members-actions";
import {
  idleBounceAcknowledgementState,
  type BounceAcknowledgementState,
} from "../members-action-state";

const errorKeys = {
  invalid_request: "acknowledgeBounces.error.invalid",
  unavailable: "acknowledgeBounces.error.unavailable",
  not_found: "acknowledgeBounces.error.notFound",
  archived: "acknowledgeBounces.error.archived",
  actor_forbidden: "acknowledgeBounces.error.forbidden",
  stale: "acknowledgeBounces.error.stale",
} as const;

/**
 * The Attention tag with its acknowledgement control. The control only names
 * the bounce set this page rendered; the server decides whether the tag
 * clears, and the tag stays in place until it does.
 */
export function MembersAttentionBadge({
  label,
  roleId,
  token,
  onAcknowledged,
}: {
  label: string;
  roleId: string;
  token: string;
  onAcknowledged: () => void;
}) {
  const t = useTranslations("Product.Outreach.members");
  const [state, action, pending] = useActionState(
    async (previous: BounceAcknowledgementState, formData: FormData) => {
      const result = await acknowledgeBouncesAction(previous, formData);
      if (result.status === "success") onAcknowledged();
      return result;
    },
    idleBounceAcknowledgementState,
  );
  return (
    <form
      action={action}
      className="flex max-w-full min-w-0 flex-col items-start gap-1"
      data-members-mutation
      aria-busy={pending}
    >
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="token" value={token} />
      <Badge
        variant="warning"
        className="h-auto max-w-full gap-0.5 py-0 pr-0.5 whitespace-normal motion-reduce:transition-none"
      >
        <span className="min-w-0 break-words">{label}</span>
        <Button
          type="submit"
          variant="ghost"
          size="icon-xs"
          className="shrink-0 rounded-full text-current hover:bg-warning/20 hover:text-current"
          aria-label={
            pending
              ? t("acknowledgeBounces.pending")
              : t("acknowledgeBounces.action")
          }
          disabled={pending}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <XIcon aria-hidden="true" />
          )}
        </Button>
      </Badge>
      {state.status === "error" ? (
        <p role="alert" className="type-caption text-destructive">
          {t(errorKeys[state.code])}
        </p>
      ) : null}
    </form>
  );
}
