"use client";

import type { Ref } from "react";

import { useTranslations } from "next-intl";
import { EllipsisIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * §C's overflow. Open candidate is not drawn in phase 1: there is no candidate
 * route to open.
 */
export function ThreadOverflow({
  classifyAgainOffered,
  classifyAgainPending,
  onAddTag,
  onClassifyAgain,
  tagOffered,
  triggerRef,
}: {
  classifyAgainOffered: boolean;
  classifyAgainPending: boolean;
  onAddTag: () => void;
  onClassifyAgain: () => void;
  tagOffered: boolean;
  triggerRef: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations("Product.Triage");
  if (!tagOffered && !classifyAgainOffered) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={t("thread.overflow.label")}
            ref={triggerRef}
            size="icon-sm"
            type="button"
            variant="ghost"
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {tagOffered ? (
          <DropdownMenuItem onClick={onAddTag}>
            {t("thread.overflow.addTag")}
          </DropdownMenuItem>
        ) : null}
        {classifyAgainOffered ? (
          <DropdownMenuItem
            disabled={classifyAgainPending}
            onClick={onClassifyAgain}
          >
            {t("thread.overflow.classifyAgain")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
