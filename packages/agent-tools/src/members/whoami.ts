import {
  loadActingMember,
  type LoadActingMemberResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { defineAgentTool } from "../runner.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";

const failures = {
  member_access_denied: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadActingMemberResult>,
  ToolFailure
>;

const input = z.strictObject({});

const output = toolResultDataSchemas.member_identity;
const focus = output.shape.focus;

const modelOutput = z.strictObject({
  displayName: z.string().max(80).nullable(),
  focus,
  memberId: z.guid(),
});

export const whoami = defineAgentTool({
  description:
    "Return the signed-in Member's id and display name, and the Company and Role the conversation is focused on, if any. Use it to answer who the user is or what is in focus.",
  gates: [],
  input,
  modelOutput,
  name: "whoami",
  output,
  personalData: "none",
  resultKind: "member_identity",
  run: async (ctx) => {
    const result = await loadActingMember(ctx.ports, ctx.actor);
    if (!result.ok) return failureResult(failures, result.error.code);
    return {
      data: {
        displayName: result.member.displayName,
        focus: {
          companyId: ctx.scope.companyId,
          roleId: ctx.scope.roleId,
        },
        memberId: result.member.memberId,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  tier: "read",
  toModel: (data) => ({
    ...data,
    displayName:
      data.displayName === null ? null : boundedText(data.displayName),
  }),
  version: 1,
});
