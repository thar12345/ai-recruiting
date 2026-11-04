"use client";

import { useState } from "react";

import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import { calibrationRemaining } from "@/features/roles/sourcing-calibration-view-model";

import { CalibrationCard } from "./calibration-card";
import { useCalibrationLabels } from "./calibration-labels";

/**
 * PRO-491. The Calibration card at the foot of the chat list column, closed
 * until the Member asks for it: a row reading "Calibration (3 to label)". From
 * the `lg` breakpoint it opens in place; below it the row opens a sheet over
 * the screen, since the list is already a drawer there. Both rows are in the
 * page and CSS shows one, so the page holds no width-dependent branch. The card
 * is Role-wide, so every chat of the Role shows the same row.
 *
 * The count is the samples left to label, and is withheld while labelling is
 * paused or the read failed: the row never states a number it does not know.
 */
export function CalibrationDisclosure({
  data,
  roleId,
}: Readonly<{ data: SourcingCalibrationData; roleId: string }>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const { labelled, markLabelled } = useCalibrationLabels();
  const [open, setOpen] = useState(false);

  if (data.status === "hidden") return null;

  // The door's remaining count already leaves out what the Member labelled
  // before this page was read, so only a label given since, to a sample still
  // listed, comes off it.
  const header =
    data.status === "ready" && data.view.labellable
      ? t("disclosure.header", {
          count: calibrationRemaining(data.view, labelled),
        })
      : t("disclosure.headerNoCount");
  const card = (
    <CalibrationCard
      data={data}
      labelled={labelled}
      onLabelled={markLabelled}
      roleId={roleId}
    />
  );

  return (
    <section
      aria-label={t("title")}
      className="min-w-0"
      data-slot="calibration-disclosure"
    >
      <Collapsible
        className="hidden min-w-0 lg:block"
        onOpenChange={setOpen}
        open={open}
      >
        <CollapsibleTrigger
          render={
            <Button
              className="w-full justify-between"
              type="button"
              variant="ghost"
            />
          }
        >
          <span className="min-w-0 truncate">{header}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className={open ? "rotate-180" : undefined}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          {/* The samples' names are third-level headings, so the open card
              needs the second level above them. */}
          <h2 className="sr-only">{t("title")}</h2>
          {card}
        </CollapsibleContent>
      </Collapsible>

      <Sheet>
        <SheetTrigger
          render={
            <Button
              className="min-h-11 w-full justify-between lg:hidden"
              type="button"
              variant="ghost"
            />
          }
        >
          <span className="min-w-0 truncate">{header}</span>
          <ChevronRightIcon aria-hidden="true" />
        </SheetTrigger>
        <SheetContent
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-md"
          closeLabel={t("disclosure.close")}
          side="right"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t("disclosure.sheetTitle")}</SheetTitle>
            <SheetDescription>
              {t("disclosure.sheetDescription")}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 pt-12">
            {card}
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
