"use client";

import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";
import { useTranslations } from "next-intl";

import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import type { SampleSettings } from "../../sample-data/settings";
import type { MemberList } from "../settings-members";
import {
  parseSettingsSection,
  type SettingsSectionId,
} from "../settings-sections";
import { ConnectionsSection } from "./connections-section";
import { EnrichmentSection } from "./enrichment-section";
import { MembersSection } from "./members-section";
import { PolicySection } from "./policy-section";
import { SendingHealthSection } from "./sending-health-section";
import { SettingsSectionNav } from "./settings-section-nav";

function initialMemberList(members: SampleSettings["members"]): MemberList {
  return members.status === "available"
    ? { members: members.members, revoked: members.revoked }
    : { members: [], revoked: [] };
}

/**
 * The settings sections beside one panel. Everything is sample data: the
 * member list is changed in this component's state and is lost on reload.
 * `data` lets a test or the `?state=unavailable` preview reach the states the
 * sample figures do not show.
 */
export function SettingsScreen({
  data,
  initialSection,
}: Readonly<{
  data: SampleSettings;
  initialSection: SettingsSectionId;
}>) {
  const t = useTranslations("V2.Settings");
  const [section, setSection] = useState(initialSection);
  const [memberList, setMemberList] = useState(() =>
    initialMemberList(data.members),
  );

  function selectSection(next: SettingsSectionId) {
    setSection(next);
    history.replaceState(null, "", v2Href(v2Routes.settings, { view: next }));
  }

  return (
    <div className="flex flex-col gap-5">
      <V2PageHeader title={t("title")} />
      <Tabs.Root
        orientation="vertical"
        value={section}
        onValueChange={(value) => selectSection(parseSettingsSection(value))}
        className="flex flex-col gap-4 md:flex-row md:items-start"
      >
        <SettingsSectionNav
          data={data}
          activeMemberCount={memberList.members.length}
        />
        <Tabs.Panel value="members" className="min-w-0 flex-1">
          <MembersSection
            section={data.members}
            list={memberList}
            onListChange={setMemberList}
          />
        </Tabs.Panel>
        <Tabs.Panel value="connections" className="min-w-0 flex-1">
          <ConnectionsSection section={data.connections} />
        </Tabs.Panel>
        <Tabs.Panel value="sending" className="min-w-0 flex-1">
          <SendingHealthSection section={data.sending} />
        </Tabs.Panel>
        <Tabs.Panel value="enrichment" className="min-w-0 flex-1">
          <EnrichmentSection section={data.enrichment} />
        </Tabs.Panel>
        <Tabs.Panel value="policy" className="min-w-0 flex-1">
          <PolicySection section={data.policy} />
        </Tabs.Panel>
      </Tabs.Root>
    </div>
  );
}
