import {
  agentSourcingPacksMaximumLimit,
  listSourcingPacks,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { packFailures } from "./pack-failures.ts";

const maximumModelPacks = 10;

const input = z.strictObject({});

const output = toolResultDataSchemas.sourcing_pack_list;
const packShape = output.shape.packs.element.shape;

const modelOutput = z.strictObject({
  packs: z
    .array(
      z.strictObject({
        createdAt: packShape.createdAt,
        matches: packShape.matches,
        nearMisses: packShape.nearMisses,
        packId: packShape.packId,
        readable: packShape.readable,
        runNumber: packShape.runNumber,
        status: packShape.status,
      }),
    )
    .max(maximumModelPacks),
  total: output.shape.total,
  truncated: z.boolean(),
});

export const sourcingListPacks = defineAgentTool({
  description:
    "List the focused Role's candidate packs, newest first: one per sourcing search run, with its id, run number, status, when it started and how many matches and near misses it holds. `readable` is false for a pack that is still being found or failed. Returns ids and counts only, never candidates.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_list_packs",
  output,
  personalData: "none",
  resultKind: "sourcing_pack_list",
  run: async (ctx) => {
    const { roleId } = ctx.scope;
    if (roleId === null) {
      return {
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      };
    }
    const result = await listSourcingPacks(ctx.ports, {
      ...ctx.actor,
      limit: agentSourcingPacksMaximumLimit,
      roleId,
    });
    if (!result.ok) return failureResult(packFailures, result.error.code);
    return {
      data: {
        packs: result.packs.map((pack) => ({
          createdAt: pack.createdAt.toISOString(),
          matches: pack.matches,
          nearMisses: pack.nearMisses,
          packId: pack.packId,
          readable: pack.readable,
          runNumber: pack.runNumber,
          source: pack.source,
          status: pack.status,
          threadId: pack.threadId,
          threadNumber: pack.threadNumber,
        })),
        roleId,
        total: result.total,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  tier: "read",
  toModel: (data) => ({
    packs: data.packs.slice(0, maximumModelPacks).map((pack) => ({
      createdAt: pack.createdAt,
      matches: pack.matches,
      nearMisses: pack.nearMisses,
      packId: pack.packId,
      readable: pack.readable,
      runNumber: pack.runNumber,
      status: pack.status,
    })),
    total: data.total,
    truncated: data.total > Math.min(data.packs.length, maximumModelPacks),
  }),
  version: 1,
});
