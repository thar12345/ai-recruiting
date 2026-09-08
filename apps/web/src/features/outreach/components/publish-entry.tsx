"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { publishCampaignMembersAction } from "../members-actions";
import { loadReadyPoolAction } from "../publish-selection-actions";
import type { PublishedSelection } from "../publish-selection-state";
import type { MembersGate } from "../members-view-model";
import { PublishDialog } from "./publish-dialog";
import { useMembersRefresh } from "./members-refresher";

/**
 * The real Publish entry. Both callbacks are the protected Server Actions
 * themselves: no fixture pool, no temporary endpoint and no candidate-producing
 * command stands in for them, so a demonstrable screen is a working one.
 */
export function PublishEntry({
  roleId,
  gate,
  archived,
  preLaunch,
  hasPublishedMembers,
  unavailable,
  onPublished,
}: {
  roleId: string;
  gate: MembersGate;
  archived: boolean;
  preLaunch: boolean;
  hasPublishedMembers: boolean;
  /** Nothing can be published right now; the card body says why. */
  unavailable: boolean;
  onPublished: (result: PublishedSelection) => void;
}) {
  const t = useTranslations("Product.Outreach.members.publish");
  const refresh = useMembersRefresh();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      {/* aria-disabled rather than disabled, the same treatment the pager uses:
          the entry stays focusable, so a keyboard reader meets it and the card
          body's sentence beside it, instead of finding nothing at all. */}
      <Button
        type="button"
        size="sm"
        ref={trigger}
        aria-disabled={unavailable}
        className="h-auto min-h-7 max-w-full min-w-0 py-1 whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        onClick={() => {
          if (!unavailable) setOpen(true);
        }}
      >
        <span className="min-w-0 break-words">
          {hasPublishedMembers ? t("openMore") : t("open")}
        </span>
      </Button>
      <PublishDialog
        roleId={roleId}
        open={open}
        onOpenChange={setOpen}
        gate={gate}
        archived={archived}
        preLaunch={preLaunch}
        returnFocus={trigger}
        loadPool={loadReadyPoolAction}
        confirmSelection={publishCampaignMembersAction}
        onPublished={(result) => {
          onPublished(result);
          // The action already revalidated; this shows the stored batch summary
          // without waiting for a navigation.
          refresh();
        }}
      />
    </>
  );
}
