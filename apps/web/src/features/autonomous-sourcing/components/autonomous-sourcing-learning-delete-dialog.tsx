"use client";

import { Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AutonomousSourcingLearningLineView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";

/**
 * Asks before a learning is deleted, with the text in front of the Member. It
 * closes when the Member confirms or cancels. What the deletion did is said once,
 * in the Learnings screen's status region.
 */
export function AutonomousSourcingLearningDeleteDialog({
  line,
  onClose,
  onConfirm,
}: Readonly<{
  line: AutonomousSourcingLearningLineView;
  onClose: () => void;
  onConfirm: () => void;
}>) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.AutonomousSourcing.role.learnings.delete");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title", { line: line.ordinal + 1 })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted p-3 type-reading break-words">
          {line.text}
        </p>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            {common("cancel")}
          </DialogClose>
          <Button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            type="button"
            variant="destructive"
          >
            <Trash2Icon data-icon="inline-start" aria-hidden="true" />
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
