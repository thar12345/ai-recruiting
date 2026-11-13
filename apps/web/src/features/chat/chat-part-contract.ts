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

export type ChatToolCall<K extends ToolResultKind> = Readonly<{
  kind: K;
  state: ChatToolCallState<K>;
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
