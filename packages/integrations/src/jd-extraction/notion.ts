import { z } from "zod";

import {
  JD_NOTION_CHUNK_LIMIT,
  JD_NOTION_MAX_BLOCK_TYPE_CHARACTERS,
  JD_NOTION_MAX_BLOCKS,
  JD_NOTION_MAX_CHILDREN_PER_BLOCK,
  JD_NOTION_MAX_CURSOR_ENTRIES,
  JD_NOTION_MAX_DEPTH,
  JD_NOTION_MAX_RICH_TEXT_SEGMENTS,
  JD_NOTION_MAX_TABLE_COLUMNS,
} from "./constants.ts";
import { SafeJdExtractionFailure } from "./internal-types.ts";

const NOTION_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Notion stores mentions and inline equations as these placeholder glyphs. */
const INLINE_PLACEHOLDERS = new Set(["‣", "⁍"]);

const SKIPPED_BLOCK_TYPES = new Set([
  "audio",
  "bookmark",
  "collection_view",
  "collection_view_page",
  "embed",
  "file",
  "image",
  "pdf",
  "transclusion_reference",
  "video",
]);

const TEXT_BLOCK_TYPES = new Set(["callout", "quote", "text", "toggle"]);
const HEADER_BLOCK_TYPES = new Set(["header", "sub_header", "sub_sub_header"]);
const CONTAINER_BLOCK_TYPES = new Set([
  "column",
  "column_list",
  "transclusion_container",
]);

const uuidSchema = z.string().regex(NOTION_UUID);

const richTextSchema = z
  .array(z.tuple([z.string()], z.unknown()))
  .max(JD_NOTION_MAX_RICH_TEXT_SEGMENTS);

const blockSchema = z.object({
  alive: z.boolean().optional(),
  content: z.array(uuidSchema).max(JD_NOTION_MAX_CHILDREN_PER_BLOCK).optional(),
  format: z
    .object({
      table_block_column_order: z
        .array(z.string().max(JD_NOTION_MAX_BLOCK_TYPE_CHARACTERS))
        .max(JD_NOTION_MAX_TABLE_COLUMNS)
        .optional(),
    })
    .optional(),
  id: uuidSchema,
  properties: z.record(z.string(), richTextSchema).optional(),
  type: z.string().max(JD_NOTION_MAX_BLOCK_TYPE_CHARACTERS),
});

type NotionBlock = z.infer<typeof blockSchema>;

export type NotionBlockEntry = Readonly<{
  block: NotionBlock | undefined;
  role: string | undefined;
}>;

/**
 * Notion returns an entry either as `{ role, value: block }` or wrapped once
 * more as `{ spaceId, value: { role, value: block } }`. The flat shape is tried
 * first, and the wrapper requires its role, because a malformed block would
 * otherwise be mistaken for a wrapper with no block.
 */
const blockEntrySchema = z.union([
  z
    .object({ role: z.string().optional(), value: blockSchema.optional() })
    .transform((entry): NotionBlockEntry => ({
      block: entry.value,
      role: entry.role,
    })),
  z
    .object({
      value: z.object({
        role: z.string(),
        value: blockSchema.optional(),
      }),
    })
    .transform((entry): NotionBlockEntry => ({
      block: entry.value.value,
      role: entry.value.role,
    })),
]);

const cursorStackSchema = z
  .array(
    z
      .array(
        z.object({
          id: uuidSchema,
          index: z.number().int().min(0),
          table: z.literal("block"),
        }),
      )
      .max(JD_NOTION_MAX_CURSOR_ENTRIES),
  )
  .max(JD_NOTION_MAX_CURSOR_ENTRIES);

const loadPageChunkResponseSchema = z.object({
  cursor: z.object({ stack: cursorStackSchema }),
  recordMap: z.object({
    block: z.record(uuidSchema, blockEntrySchema),
  }),
});

export type NotionCursorStack = z.infer<typeof cursorStackSchema>;

export type NotionBlocks = Map<string, NotionBlockEntry>;

export type NotionChunk = Readonly<{
  blocks: NotionBlocks;
  cursorStack: NotionCursorStack;
}>;

export function buildLoadPageChunkBody(
  pageId: string,
  cursorStack: NotionCursorStack,
  chunkNumber: number,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      chunkNumber,
      cursor: { stack: cursorStack },
      limit: JD_NOTION_CHUNK_LIMIT,
      pageId,
      verticalColumns: false,
    }),
  );
}

export function parseLoadPageChunkResponse(value: unknown): NotionChunk {
  const parsed = loadPageChunkResponseSchema.safeParse(value);
  if (!parsed.success) throw new SafeJdExtractionFailure("extraction_failed");

  const blocks: NotionBlocks = new Map();
  for (const [id, entry] of Object.entries(parsed.data.recordMap.block)) {
    blocks.set(id.toLowerCase(), Object.freeze(entry));
  }
  return Object.freeze({
    blocks,
    cursorStack: parsed.data.cursor.stack,
  });
}

export function mergeNotionBlocks(
  target: NotionBlocks,
  source: NotionBlocks,
): void {
  for (const [id, entry] of source) target.set(id, entry);
  if (target.size > JD_NOTION_MAX_BLOCKS) {
    throw new SafeJdExtractionFailure("too_large");
  }
}

function isReadable(entry: NotionBlockEntry | undefined): entry is Readonly<{
  block: NotionBlock;
  role: string | undefined;
}> {
  return (
    entry?.block !== undefined &&
    entry.role !== "none" &&
    entry.block.alive !== false
  );
}

/** A page Notion will not serve anonymously comes back without a usable block. */
export function readablePageBlock(
  pageId: string,
  blocks: NotionBlocks,
): NotionBlock {
  const entry = blocks.get(pageId);
  if (entry?.block === undefined || entry.role === "none") {
    throw new SafeJdExtractionFailure("login_required");
  }
  if (entry.block.alive === false) throw new SafeJdExtractionFailure("empty");
  return entry.block;
}

function richText(value: NotionBlock["properties"], name: string): string {
  const segments = value?.[name];
  if (segments === undefined) return "";
  let text = "";
  for (const segment of segments) {
    const first = segment[0];
    if (!INLINE_PLACEHOLDERS.has(first)) text += first;
  }
  return text;
}

type Walk = {
  readonly blocks: NotionBlocks;
  bodyHasText: boolean;
  readonly lines: string[];
  readonly visited: Set<string>;
};

function push(walk: Walk, line: string): void {
  if (line.trim().length > 0) walk.bodyHasText = true;
  walk.lines.push(line);
}

function tableRowLine(
  row: NotionBlock,
  columnOrder: readonly string[],
): string {
  return columnOrder
    .map((column) => richText(row.properties, column).trim())
    .join(" | ");
}

function walkTable(walk: Walk, table: NotionBlock): void {
  const columnOrder = table.format?.table_block_column_order ?? [];
  for (const childId of table.content ?? []) {
    const id = childId.toLowerCase();
    if (walk.visited.has(id)) continue;
    walk.visited.add(id);
    const entry = walk.blocks.get(id);
    if (!isReadable(entry) || entry.block.type !== "table_row") continue;
    const line = tableRowLine(entry.block, columnOrder);
    if (line.replaceAll("|", "").trim().length > 0) push(walk, line);
  }
}

function walkChildren(walk: Walk, parent: NotionBlock, depth: number): void {
  if (depth > JD_NOTION_MAX_DEPTH) return;
  let listNumber = 0;

  for (const childId of parent.content ?? []) {
    const id = childId.toLowerCase();
    if (walk.visited.has(id)) continue;
    walk.visited.add(id);
    const entry = walk.blocks.get(id);
    if (!isReadable(entry)) continue;
    const block = entry.block;
    listNumber = block.type === "numbered_list" ? listNumber + 1 : 0;
    const title = richText(block.properties, "title");

    if (TEXT_BLOCK_TYPES.has(block.type)) {
      push(walk, title);
      walkChildren(walk, block, depth + 1);
    } else if (HEADER_BLOCK_TYPES.has(block.type)) {
      push(walk, "");
      push(walk, title);
      walkChildren(walk, block, depth + 1);
    } else if (block.type === "bulleted_list" || block.type === "to_do") {
      push(walk, `- ${title}`);
      walkChildren(walk, block, depth + 1);
    } else if (block.type === "numbered_list") {
      push(walk, `${listNumber}. ${title}`);
      walkChildren(walk, block, depth + 1);
    } else if (block.type === "code") {
      push(walk, title);
    } else if (CONTAINER_BLOCK_TYPES.has(block.type)) {
      walkChildren(walk, block, depth + 1);
    } else if (block.type === "table") {
      walkTable(walk, block);
    } else if (block.type === "divider") {
      push(walk, "");
    } else if (!SKIPPED_BLOCK_TYPES.has(block.type)) {
      push(walk, title);
    }
  }
}

/**
 * Renders the page title and its readable blocks, in page order, as plain text.
 * Nothing beyond the title is an empty description.
 */
export function recordMapToText(pageId: string, blocks: NotionBlocks): string {
  const page = readablePageBlock(pageId, blocks);
  const walk: Walk = {
    blocks,
    bodyHasText: false,
    lines: [],
    visited: new Set([pageId]),
  };
  const title = richText(page.properties, "title");
  if (title.trim().length > 0) walk.lines.push(title);

  walkChildren(walk, page, 1);
  if (!walk.bodyHasText) throw new SafeJdExtractionFailure("empty");
  return walk.lines.join("\n");
}
