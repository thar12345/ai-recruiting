import type {
  SourcingChatModelComponent,
  ToolResult,
  ToolResultData,
  ToolResultKind,
} from "@provena/contracts";

/**
 * What the model may choose to show: text, a fact list, the companies it found
 * with a data provider, and suggested replies. Each carries its own `kind`, and
 * the display `company_list` is not the tool result kind of the same name, so a
 * `ChatPart` tells the two apart by `type`.
 */
export type ChatDisplayComponent = SourcingChatModelComponent;

/**
 * Where a tool call is. The first three are the web's own: the call has not
 * finished, was stopped, or its result was redacted. Every other state is the
 * tool's own `ToolResult`.
 */
export type ChatToolCallState<K extends ToolResultKind> =
  | Readonly<{ status: "running" }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "redacted" }>
  | ToolResult<ToolResultData<K>>;

/**
 * `checkedPersonIds` are the people the call concerns that the conversation
 * read looked up, and `suppressedPersonIds` those of them suppressed for the
 * conversation's Company, as the read reported them. Both are absent when
 * nobody checked, which a call streamed live always is. A component that offers
 * a contact action shows it only for a person who is in the checked list and not
 * in the suppressed one (`SuppressionGate`).
 */
export type ChatToolCall<K extends ToolResultKind> = Readonly<{
  checkedPersonIds?: readonly string[];
  kind: K;
  state: ChatToolCallState<K>;
  suppressedPersonIds?: readonly string[];
  toolCallId: string;
}>;

export type AnyChatToolCall = {
  [K in ToolResultKind]: ChatToolCall<K>;
}[ToolResultKind];

/**
 * One part of an assistant message, as the chat draws it. A part that this
 * build cannot describe is `unsupported`, never raw data.
 */
export type ChatPart =
  | Readonly<{ component: ChatDisplayComponent; type: "display" }>
  | Readonly<{ call: AnyChatToolCall; type: "tool" }>
  | Readonly<{ type: "unsupported" }>;
