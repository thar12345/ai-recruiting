"use client";

import { Tabs } from "@base-ui/react/tabs";
import { useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";

import type { SampleSettings } from "../../sample-data/settings";
import {
  needsAttentionCount,
  sendingMailboxCount,
  settingsSectionIds,
  type SettingsSectionId,
} from "../settings-sections";

type SectionNote = Readonly<{ text: string; warning: boolean }>;

/** The section list: a vertical tab list, with a short note beside some labels. */
export function SettingsSectionNav({
  activeMemberCount,
  data,
}: Readonly<{
  /** Live count, since members can be added and removed on this screen. */
  activeMemberCount: number;
  data: SampleSettings;
}>) {
  const t = useTranslations("V2.Settings.sections");
  const tMembers = useTranslations("Product.Settings.members");
  const tSending = useTranslations("Product.Settings.connections.instantly");

  const labels: Record<SettingsSectionId, string> = {
    members: tMembers("title"),
    connections: t("connections"),
    sending: tSending("health.title"),
    enrichment: t("enrichment"),
    policy: t("policy"),
  };

  const attention = needsAttentionCount(data.connections);
  const mailboxes = sendingMailboxCount(data.sending);
  const notes: Record<SettingsSectionId, SectionNote | null> = {
    members:
      data.members.status === "unavailable"
        ? null
        : {
            text: t("membersNote", { count: activeMemberCount }),
            warning: false,
          },
    connections:
      attention === null || attention === 0
        ? null
        : { text: t("needsAttention", { count: attention }), warning: true },
    sending:
      mailboxes === null
        ? null
        : { text: t("mailboxesNote", { count: mailboxes }), warning: false },
    enrichment: null,
    policy: null,
  };

  return (
    <V2Card className="p-2 md:w-80 md:shrink-0">
      <Tabs.List aria-label={t("label")} className="flex flex-col gap-0.5">
        {settingsSectionIds.map((id) => {
          const note = notes[id];

          return (
            <Tabs.Tab
              key={id}
              value={id}
              className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[0.625rem] px-3 py-2 text-left font-medium hover:bg-v2-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent data-active:bg-v2-accent-tint data-active:font-semibold data-active:text-v2-accent"
            >
              <span>{labels[id]}</span>
              {note === null ? null : (
                <span
                  data-warning={note.warning ? "" : undefined}
                  className="type-v2-small font-normal text-v2-muted-foreground data-warning:font-semibold data-warning:text-v2-warning-foreground"
                >
                  {note.text}
                </span>
              )}
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </V2Card>
  );
}
