import { describe, expect, it } from "vitest";

import { sampleCompanyCards } from "./companies";
import { roleBrainSample } from "./chat/role-brain";
import {
  sampleMcpPullDeltas,
  sampleMcpRecords,
  sampleMcpToday,
  type McpBrain,
  type McpCompanyRecord,
  type McpFocusKey,
} from "./mcp";
import { sampleCompanies, sampleRoles } from "./shared";

const records = Object.values(sampleMcpRecords);

function brains(
  record: McpCompanyRecord,
): readonly (readonly [McpFocusKey, McpBrain])[] {
  return [
    ...(record.companyBrain === null
      ? []
      : [["company", record.companyBrain] as const]),
    ...Object.entries(record.roleBrains).map(
      ([roleId, brain]) => [roleId as McpFocusKey, brain] as const,
    ),
  ];
}

function itemSourceIds(brain: McpBrain): readonly string[] {
  return brain.sections.flatMap((section) =>
    section.items.flatMap((item) =>
      item.sourceId === null ? [] : [item.sourceId],
    ),
  );
}

describe("the /v2 MCP sample data", () => {
  it("holds one record per sample company", () => {
    expect(Object.keys(sampleMcpRecords).sort()).toEqual(
      sampleCompanies.map(({ id }) => id).sort(),
    );
    for (const company of sampleCompanies) {
      expect(sampleMcpRecords[company.id].companyId).toBe(company.id);
      expect(sampleMcpRecords[company.id].connectorUrl).toBe(
        `mcp.provena.example/c/${company.id}`,
      );
    }
  });

  it("agrees with the Companies cards on the assistant and the connector state", () => {
    for (const card of sampleCompanyCards) {
      if (card.companyId === null) continue;
      const connector = sampleMcpRecords[card.companyId].connector;

      switch (card.connector.state) {
        case "connected":
          expect(connector.status, card.key).toBe("active");
          expect(connector.assistant, card.key).toBe(card.connector.kind);
          break;
        case "inactive":
          expect(connector.status, card.key).toBe("inactive");
          expect(connector.assistant, card.key).toBe(card.connector.kind);
          break;
        default:
          expect(connector.status, card.key).toBe("notConnected");
      }
    }
  });

  it("sets Lumen inactive with the day access was removed, and no one else", () => {
    for (const record of records) {
      const { connector } = record;
      if (connector.status === "inactive") {
        expect(record.companyId).toBe("lumen");
        expect(connector.removedOn).not.toBeNull();
      } else if (connector.status === "active") {
        expect(connector.removedOn, record.companyId).toBeNull();
      }
    }
  });

  it("agrees with the Companies cards on each Company Brain version and day", () => {
    for (const card of sampleCompanyCards) {
      if (card.companyId === null) continue;
      const brain = sampleMcpRecords[card.companyId].companyBrain;

      if (card.brain === null) {
        expect(brain, card.key).toBeNull();
        continue;
      }
      const today = Date.parse(sampleMcpToday);
      const updated = Date.parse((brain?.updatedAt ?? "").slice(0, 10));

      expect(brain?.version, card.key).toBe(card.brain.version);
      expect((today - updated) / 86_400_000, card.key).toBe(
        card.brain.updatedDaysAgo,
      );
    }
  });

  it("agrees with the chat Role Brain sample on the Founding Engineer's version and date", () => {
    const brain = sampleMcpRecords.string.roleBrains.fe;

    expect(brain?.version).toBe(roleBrainSample.version);
    expect(Date.parse(brain?.updatedAt ?? "")).toBe(roleBrainSample.updatedAt);
    expect(brain?.updatedVia).toBe(roleBrainSample.updatedVia);
  });

  it("gives a Brain only to a company and role that exist, and Harbor none", () => {
    const roleIds = new Set<string>(sampleRoles.map(({ id }) => id));

    for (const record of records) {
      for (const roleId of Object.keys(record.roleBrains)) {
        expect(roleIds.has(roleId), roleId).toBe(true);
        expect(
          sampleRoles.find(({ id }) => id === roleId)?.companyId,
          roleId,
        ).toBe(record.companyId);
      }
    }
    expect(sampleMcpRecords.harbor.companyBrain).toBeNull();
    expect(sampleMcpRecords.harbor.roleBrains).toEqual({});
    expect(sampleMcpRecords.harbor.sources).toEqual([]);
  });

  it("makes every Brain item cite a source that can feed its Brain", () => {
    for (const record of records) {
      for (const [focus, brain] of brains(record)) {
        for (const section of brain.sections) {
          for (const item of section.items) {
            if (item.sourceId === null) {
              expect(item.sourceType, item.id).toBe("web");
              continue;
            }
            const source = record.sources.find(
              ({ id }) => id === item.sourceId,
            );

            expect(source, item.id).toBeDefined();
            expect(source?.focuses, item.id).toContain(focus);
          }
        }
      }
    }
  });

  it("feeds at least one Brain item from every source, in every focus the source lists", () => {
    for (const record of records) {
      for (const source of record.sources) {
        for (const focus of source.focuses) {
          const brain =
            focus === "company"
              ? record.companyBrain
              : record.roleBrains[focus];

          expect(
            brain === null || brain === undefined ? [] : itemSourceIds(brain),
            `${source.id} in ${focus}`,
          ).toContain(source.id);
        }
      }
    }
  });

  it("gives every source and Brain item its own id", () => {
    const sourceIds = records.flatMap((record) =>
      record.sources.map(({ id }) => id),
    );
    const itemIds = records.flatMap((record) =>
      brains(record).flatMap(([, brain]) =>
        brain.sections.flatMap((section) => section.items.map(({ id }) => id)),
      ),
    );

    expect(new Set(sourceIds).size).toBe(sourceIds.length);
    expect(new Set(itemIds).size).toBe(itemIds.length);
  });

  it("keeps the pull delta's items citing its own new sources, with ids that are free", () => {
    const record = sampleMcpRecords.string;
    const delta = sampleMcpPullDeltas.string;
    const existing = new Set([
      ...record.sources.map(({ id }) => id),
      ...brains(record).flatMap(([, brain]) =>
        brain.sections.flatMap((section) => section.items.map(({ id }) => id)),
      ),
    ]);

    expect(Object.keys(sampleMcpPullDeltas)).toEqual(["string"]);
    for (const source of delta?.sources ?? []) {
      expect(existing.has(source.id), source.id).toBe(false);
    }
    for (const entry of delta?.items ?? []) {
      expect(existing.has(entry.item.id), entry.item.id).toBe(false);
      expect(
        delta?.sources.find(({ id }) => id === entry.item.sourceId)?.focuses,
        entry.item.id,
      ).toContain(entry.focus);
    }
  });

  it("holds an invite for Harbor on a reserved example address", () => {
    const { connector } = sampleMcpRecords.harbor;

    expect(connector.status).toBe("notConnected");
    expect(connector.status === "notConnected" && connector.invite.email).toBe(
      "ops@harbor.example",
    );
  });
});
