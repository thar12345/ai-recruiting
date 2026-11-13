import {
  renameAgentConversation,
  type RenameAgentConversationResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { failureResult, type ToolFailure } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import {
  conversationConflict,
  conversationWriteFailures,
  readConversationHead,
} from "./conversation-head.ts";

const failures = {
  ...conversationWriteFailures,
} as const satisfies Record<
  Exclude<
    RenameAgentConversationResult["outcome"],
    "conflict" | "renamed" | "title_locked" | "unchanged"
  >,
  ToolFailure
>;

const input = z.strictObject({ title: z.string().min(1).max(120) });

const output = toolResultDataSchemas.conversation_title;

const modelOutput = z.strictObject({
  applied: z.boolean(),
  title: z.string().max(80),
});

export const conversationRename = defineAgentTool({
  description:
    "Name this chat with a short title, at most 120 characters, taken from the Member's first message. Call it once, in your first reply of a chat that has no earlier turns. It never replaces a title the Member chose: applied is then false and the Member's title stays.",
  gates: [],
  input,
  modelOutput,
  name: "conversation_rename",
  output,
  personalData: "none",
  resultKind: "conversation_title",
  run: async (ctx, request) => {
    const head = await readConversationHead(ctx);
    if (!head.ok) return head.failure;

    const renamed = await renameAgentConversation(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      correlationId: ctx.correlationId,
      expectedLockVersion: head.head.lockVersion,
      source: "agent",
      title: request.title,
    });
    if (renamed.outcome === "conflict") {
      return conversationConflict(
        ctx,
        head.head.lockVersion,
        renamed.lockVersion,
      );
    }
    if (
      renamed.outcome !== "renamed" &&
      renamed.outcome !== "unchanged" &&
      renamed.outcome !== "title_locked"
    ) {
      return failureResult(failures, renamed.outcome);
    }
    if (renamed.title === null) {
      return {
        reason: "title_unreadable",
        retryable: false,
        status: "unavailable",
      };
    }
    return {
      data: {
        applied: renamed.outcome !== "title_locked",
        title: renamed.title,
      },
      replayed: renamed.outcome === "unchanged",
      status: "ok",
    };
  },
  scope: "none",
  tier: "internal_edit",
  toModel: (data) => ({
    applied: data.applied,
    title: boundedText(data.title),
  }),
  version: 1,
});
