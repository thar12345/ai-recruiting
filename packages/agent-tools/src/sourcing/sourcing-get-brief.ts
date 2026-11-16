import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { defineAgentTool } from "../runner.ts";
import {
  briefData,
  modelBrief,
  modelBriefOutput,
  readRoleBrainVersion,
  readStoredBrief,
} from "./brief-tool-data.ts";

const input = z.strictObject({ roleId: z.uuid() });

/**
 * Reads the search brief of the Role in focus in this chat: what is answered,
 * what is still open and whether the brief is ready. A replayed result of an
 * earlier turn goes stale when the Member answers a card, so this read, not the
 * transcript, is what the agent trusts.
 */
export const sourcingGetBrief = defineAgentTool({
  description:
    "Read the focused Role's search brief: item statuses, sources and answers, required items still open, and readiness. Version 0 means none saved. Call it before asking or recording, and after a card answer.",
  gates: [],
  input,
  modelOutput: modelBriefOutput,
  name: "sourcing_get_brief",
  output: toolResultDataSchemas.sourcing_brief,
  personalData: "none",
  resultKind: "sourcing_brief",
  run: async (ctx, request) => {
    const read = await readStoredBrief(ctx, request.roleId, async () => {
      const role = await readRoleBrainVersion(ctx, request.roleId);
      return role.ok ? role.brief.roleBrain.versionId : null;
    });
    if (!read.ok) return read.failure;
    return {
      data: briefData(request.roleId, read.stored),
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "read",
  toModel: modelBrief,
  version: 1,
});
