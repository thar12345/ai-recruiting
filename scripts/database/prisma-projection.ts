const topLevelBlockKinds = new Set([
  "datasource",
  "enum",
  "generator",
  "model",
  "view",
]);
const projectionBlockKinds = new Set(["enum", "model", "view"]);
const protectedRevisionIdentity = "model:app.schema_revisions";
const maximumSchemaLength = 4 * 1024 * 1024;
const maximumBlockCount = 10_000;
const prismaIdentifierStart = /^\p{L}$/u;
const prismaIdentifierContinuation = /^(?:\p{L}|[0-9_])$/u;
const prismaSpaceSeparator = /^\p{Zs}$/u;
const inferredManyRelationCorrections = Object.freeze([
  ["sequence_enrollments", "sequence_send_plans", "sequence_send_plans"],
  [
    "campaign_versions",
    "campaigns_campaigns_current_version_id_id_company_idTocampaign_versions",
    "campaigns",
  ],
  [
    "campaign_versions",
    "campaigns_campaigns_launched_version_id_id_company_idTocampaign_versions",
    "campaigns",
  ],
  ["roles", "campaigns", "campaigns"],
  ["roles", "sourcing_runs", "sourcing_runs"],
  // parent_run_id carries a single-column partial unique index (at most one
  // non-terminal continuation/rescore child per parent); Prisma infers a 1:1
  // inverse from that column alone, but a parent can still have superseded or
  // dead-lettered historical children. Keep the checked Client's many-side
  // shape, matching the review_actions correction below for the same reason.
  [
    "sourcing_runs",
    "other_sourcing_runs_sourcing_runs_parent_run_idTosourcing_runs",
    "sourcing_runs",
  ],
  [
    "candidate_state_events",
    "candidacies_candidacies_current_state_event_id_idTocandidate_state_events",
    "candidacies",
  ],
  ["candidate_evaluations", "candidacies", "candidacies"],
  [
    "company_brain_versions",
    "company_brains_company_brains_current_version_id_idTocompany_brain_versions",
    "company_brains",
  ],
  [
    "person_profile_snapshots",
    "people_people_current_profile_snapshot_id_idToperson_profile_snapshots",
    "people",
  ],
  // person_id is the facts row's primary key, so the composite (snapshot, person) foreign key looks
  // one-to-one to Prisma. A snapshot can still be named by one person's facts only until the next run
  // replaces them, and the checked Client keeps the many-side shape.
  ["person_profile_snapshots", "person_career_facts", "person_career_facts"],
  // A person has at most one open refresh request, a single-column partial unique key on person_id that
  // makes Prisma infer a one-to-one inverse, while the person keeps every settled refresh. Keep the many side.
  ["people", "person_profile_refreshes", "person_profile_refreshes"],
  ["sourcing_run_results", "review_actions", "review_actions"],
  // The result+strategy uniqueness implies at most one evaluation, but Prisma
  // cannot validate the inferred optional inverse without an exact five-column
  // unique key on the evaluation FK. Keep the checked Client's many-side shape.
  [
    "sourcing_run_results",
    "candidate_evaluations_candidate_evaluations_sourcing_run_result_id_role_id_person_id_profile_snapshot_id_strategy_version_idTosourcing_run_results",
    "candidate_evaluations",
  ],
  [
    "context_brain_versions",
    "context_brains_context_brains_current_version_id_idTocontext_brain_versions",
    "context_brains",
  ],
  // An item is extracted again after a failure, so it has many attempts; the partial unique keys on
  // item_id (one live and one extracted attempt) make Prisma infer a 1:1 inverse it cannot validate.
  ["context_items", "context_item_extractions", "context_item_extractions"],
  // A Brain has many builds and so does a version it read or made, but the partial unique keys on
  // brain_id (one queued and one composing build) make Prisma infer a 1:1 inverse from each foreign
  // key that starts with brain_id.
  [
    "context_brain_versions",
    "context_brain_builds_context_brain_builds_previous_version_id_brain_idTocontext_brain_versions",
    "context_brain_builds",
  ],
  [
    "context_brain_versions",
    "context_brain_builds_context_brain_builds_version_id_brain_idTocontext_brain_versions",
    "context_brain_builds",
  ],
  [
    "context_brains",
    "context_brain_builds_context_brain_builds_brain_id_company_id_scopeTocontext_brains",
    "context_brain_builds",
  ],
  [
    "context_brains",
    "context_brain_builds_context_brain_builds_brain_id_role_idTocontext_brains",
    "context_brain_builds",
  ],
  [
    "role_brain_versions",
    "role_brains_role_brains_current_version_id_idTorole_brain_versions",
    "role_brains",
  ],
  [
    "role_brain_versions",
    "role_brains_role_brains_latest_approved_version_id_idTorole_brain_versions",
    "role_brains",
  ],
  [
    "job_description_versions",
    "roles_roles_current_job_description_id_idTojob_description_versions",
    "roles",
  ],
  [
    "strategy_versions",
    "strategies_strategies_current_version_id_idTostrategy_versions",
    "strategies",
  ],
  [
    "strategy_versions",
    "strategies_strategies_latest_approved_version_id_idTostrategy_versions",
    "strategies",
  ],
  ["feedback_events", "submission_decisions", "submission_decisions"],
  ["candidacies", "submissions", "submissions"],
  [
    "local_outreach_acceptance_recipients",
    "local_outreach_acceptance_effects",
    "local_outreach_acceptance_effects",
  ],
  [
    "conversations",
    "submissions_submissions_slack_conversation_id_company_id_role_id_candidacy_idToconversations",
    "submissions",
  ],
  [
    "message_drafts",
    "submissions_submissions_source_draft_id_company_id_role_id_candidacy_idTomessage_drafts",
    "submissions",
  ],
  ["reply_label_events", "reply_label_event_notes", "reply_label_event_notes"],
  ["companies", "slack_channel_requests", "slack_channel_requests"],
  ["companies", "slack_channels", "slack_channels"],
  // A result holds a rejection and the approval that supersedes it, and the
  // partial unique key on result_id (one original decision) makes Prisma infer a
  // 1:1 inverse from each foreign key that names result_id. The judgement the
  // Member saw is shared by both, so it keeps the many side too.
  [
    "autonomous_sourcing_results",
    "autonomous_sourcing_review_decisions_autonomous_sourcing_review_decisions_result_id_role_idToautonomous_sourcing_results",
    "autonomous_sourcing_review_decisions",
  ],
  [
    "autonomous_sourcing_results",
    "autonomous_sourcing_review_decisions_autonomous_sourcing_review_decisions_result_id_person_idToautonomous_sourcing_results",
    "autonomous_sourcing_review_decisions",
  ],
  [
    "autonomous_sourcing_judgements",
    "autonomous_sourcing_review_decisions",
    "autonomous_sourcing_review_decisions",
  ],
  // A decision is superseded at most once, but the key that says so is on
  // supersedes_decision_id alone while the foreign key also names result_id, which
  // Prisma cannot validate as one-to-one. Keep the many side, as parent_run_id does.
  [
    "autonomous_sourcing_review_decisions",
    "other_autonomous_sourcing_review_decisions",
    "autonomous_sourcing_review_decisions",
  ],
  // The key that says a Role has one client exclusion is on role_id alone, which
  // is part of both the Role's foreign key and the target company's composite one,
  // so Prisma infers a 1:1 inverse it cannot validate. A Role has many exclusions
  // and a listed company can be the source of several, so both keep the many side.
  ["roles", "autonomous_sourcing_exclusions", "autonomous_sourcing_exclusions"],
  [
    "autonomous_sourcing_target_companies",
    "autonomous_sourcing_exclusions",
    "autonomous_sourcing_exclusions",
  ],
  // The Role id is the learnings pointer's key and carries the one-open-cycle
  // key on cycles, and it is part of the composite foreign key to a learnings
  // version in both, so Prisma infers a 1:1 inverse it cannot validate. A version
  // is the current one of at most one Role's pointer and can be read by many
  // cycles, so both keep the many side.
  [
    "autonomous_sourcing_learning_versions",
    "autonomous_sourcing_learnings",
    "autonomous_sourcing_learnings",
  ],
  [
    "autonomous_sourcing_learning_versions",
    "autonomous_sourcing_cycles",
    "autonomous_sourcing_cycles",
  ],
] as const);

interface TopLevelBlock {
  readonly body: string;
  readonly canonical: string;
  readonly kind: string;
  readonly name: string;
}

interface ProjectionBlock extends TopLevelBlock {
  readonly identity: string;
}

interface IntrospectedProjectionBlock extends ProjectionBlock {
  readonly databaseSchema: "app" | "auth";
}

interface ModelReference {
  readonly arity: "" | "?" | "[]";
  readonly block: IntrospectedProjectionBlock;
  readonly field: string;
  readonly type: string;
}

export class PrismaProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrismaProjectionError";
  }
}

function malformedSchema(): PrismaProjectionError {
  return new PrismaProjectionError(
    "The formatted Prisma schema could not be verified safely.",
  );
}

function normalizedSchema(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximumSchemaLength ||
    value.includes("\0") ||
    value.includes("\f") ||
    value.startsWith("\uFEFF")
  ) {
    throw malformedSchema();
  }

  return value.replace(/\r\n?/gu, "\n");
}

function codePointAt(value: string, index: number): string | undefined {
  const codePoint = value.codePointAt(index);
  return codePoint === undefined ? undefined : String.fromCodePoint(codePoint);
}

function isIdentifierStart(character: string | undefined): boolean {
  return character !== undefined && prismaIdentifierStart.test(character);
}

function isIdentifierContinuation(character: string | undefined): boolean {
  return (
    character !== undefined && prismaIdentifierContinuation.test(character)
  );
}

function identifierAt(
  schema: string,
  start: number,
): { readonly end: number; readonly value: string } | undefined {
  const first = codePointAt(schema, start);
  if (first === undefined || !isIdentifierStart(first)) return undefined;
  let end = start + first.length;
  let character = codePointAt(schema, end);
  while (character !== undefined && isIdentifierContinuation(character)) {
    end += character.length;
    character = codePointAt(schema, end);
  }
  return { end, value: schema.slice(start, end) };
}

function configurationNameAt(
  schema: string,
  start: number,
): { readonly end: number; readonly value: string } | undefined {
  let end = start;
  let character = codePointAt(schema, end);
  while (
    character !== undefined &&
    !isWhitespace(character) &&
    character !== "{" &&
    character !== "}" &&
    !schema.startsWith("//", end) &&
    !schema.startsWith("/*", end)
  ) {
    end += character.length;
    character = codePointAt(schema, end);
  }

  return end === start ? undefined : { end, value: schema.slice(start, end) };
}

function isWhitespace(character: string | undefined): boolean {
  return (
    character === "\t" ||
    character === "\n" ||
    (character !== undefined && prismaSpaceSeparator.test(character))
  );
}

function skipTrivia(schema: string, start: number): number {
  let index = start;
  while (index < schema.length) {
    let character = codePointAt(schema, index);
    while (character !== undefined && isWhitespace(character)) {
      index += character.length;
      character = codePointAt(schema, index);
    }

    if (schema.startsWith("//", index)) {
      const newline = schema.indexOf("\n", index + 2);
      index = newline < 0 ? schema.length : newline + 1;
      continue;
    }
    if (schema.startsWith("/*", index)) {
      const closing = schema.indexOf("*/", index + 2);
      if (closing < 0) throw malformedSchema();
      index = closing + 2;
      continue;
    }
    return index;
  }
  return index;
}

function blockEnd(schema: string, openingBrace: number): number | undefined {
  let depth = 0;
  let inBlockComment = false;
  let inLineComment = false;
  let inString = false;
  let escaped = false;

  for (let index = openingBrace; index < schema.length; index += 1) {
    const character = schema[index];
    const next = schema[index + 1];

    if (inLineComment) {
      if (character === "\n") inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      if (character === "*" && next === "/") {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === "/" && next === "/") {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (character === "/" && next === "*") {
      inBlockComment = true;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === "{") {
      depth += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
      if (depth < 0) return undefined;
    }
  }

  return undefined;
}

export function parsePrismaBlocks(schema: string): readonly TopLevelBlock[] {
  const normalized = normalizedSchema(schema);
  const blocks: TopLevelBlock[] = [];
  let index = skipTrivia(normalized, 0);

  while (index < normalized.length) {
    const kind = identifierAt(normalized, index);
    if (kind === undefined || !topLevelBlockKinds.has(kind.value)) {
      throw malformedSchema();
    }

    const nameStart = skipTrivia(normalized, kind.end);
    const name =
      kind.value === "generator" || kind.value === "datasource"
        ? configurationNameAt(normalized, nameStart)
        : identifierAt(normalized, nameStart);
    if (name === undefined) throw malformedSchema();

    const openingBrace = skipTrivia(normalized, name.end);
    if (normalized[openingBrace] !== "{") throw malformedSchema();

    const end = blockEnd(normalized, openingBrace);
    if (end === undefined) throw malformedSchema();

    blocks.push(
      Object.freeze({
        body: normalized.slice(openingBrace + 1, end - 1),
        canonical: normalized.slice(index, end).trim(),
        kind: kind.value,
        name: name.value,
      }),
    );
    if (blocks.length > maximumBlockCount) throw malformedSchema();
    index = skipTrivia(normalized, end);
  }

  return Object.freeze(blocks);
}

function verifyScaffolding(blocks: readonly TopLevelBlock[]): void {
  const generators = blocks.filter(({ kind }) => kind === "generator");
  const datasources = blocks.filter(({ kind }) => kind === "datasource");
  if (generators.length !== 1 || datasources.length !== 1) {
    throw new PrismaProjectionError(
      "The Prisma query projection must contain one generator and one datasource.",
    );
  }
}

function commentMaskedBody(body: string): string {
  const masked = new Uint16Array(body.length);
  for (let index = 0; index < body.length; index += 1) {
    masked[index] = body.charCodeAt(index);
  }

  let escaped = false;
  let inString = false;
  let index = 0;

  while (index < body.length) {
    const character = body[index];
    const next = body[index + 1];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      index += 1;
      continue;
    }

    if (character === '"') {
      inString = true;
      index += 1;
      continue;
    }
    if (character === "/" && next === "/") {
      const newline = body.indexOf("\n", index + 2);
      const end = newline < 0 ? body.length : newline;
      masked.fill(32, index, end);
      index = end;
      continue;
    }
    if (character === "/" && next === "*") {
      const closing = body.indexOf("*/", index + 2);
      if (closing < 0) throw malformedSchema();
      const end = closing + 2;
      for (let commentIndex = index; commentIndex < end; commentIndex += 1) {
        if (masked[commentIndex] !== 10) masked[commentIndex] = 32;
      }
      index = end;
      continue;
    }
    index += 1;
  }

  if (inString) throw malformedSchema();
  const chunks: string[] = [];
  const chunkSize = 16 * 1024;
  for (let start = 0; start < masked.length; start += chunkSize) {
    chunks.push(
      String.fromCharCode(...masked.subarray(start, start + chunkSize)),
    );
  }
  return chunks.join("");
}

function decodedDirective(
  maskedBody: string,
  directive: "map" | "schema",
): string | undefined {
  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  const namedArgument =
    directive === "map"
      ? `(?:name${horizontalWhitespace}*:${horizontalWhitespace}*)?`
      : "";
  const occurrencePattern = new RegExp(
    `^${horizontalWhitespace}*@@${directive}\\b.*$`,
    "gmu",
  );
  const validPattern = new RegExp(
    `^${horizontalWhitespace}*@@${directive}\\(${horizontalWhitespace}*${namedArgument}(?<value>"(?:\\\\.|[^"\\\\\n])*")${horizontalWhitespace}*\\)${horizontalWhitespace}*$`,
    "mu",
  );

  let occurrence: RegExpExecArray | undefined;
  while (true) {
    const match = occurrencePattern.exec(maskedBody);
    if (match === null) break;
    if (occurrence !== undefined) {
      throw new PrismaProjectionError(
        "A Prisma projection block has an invalid database mapping.",
      );
    }
    occurrence = match;
  }

  if (occurrence === undefined) return undefined;
  const literal = validPattern.exec(occurrence[0])?.groups?.value;
  if (literal === undefined) {
    throw new PrismaProjectionError(
      "A Prisma projection block has an invalid database mapping.",
    );
  }

  try {
    const decoded: unknown = JSON.parse(literal);
    if (
      typeof decoded !== "string" ||
      decoded.length === 0 ||
      decoded.includes("\0")
    ) {
      throw new Error("invalid mapping");
    }
    return decoded;
  } catch {
    throw new PrismaProjectionError(
      "A Prisma projection block has an invalid database mapping.",
    );
  }
}

function hasBlockDirective(maskedBody: string, directive: string): boolean {
  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  return new RegExp(`^${horizontalWhitespace}*@@${directive}\\b`, "mu").test(
    maskedBody,
  );
}

function compareIdentity(left: ProjectionBlock, right: ProjectionBlock) {
  if (left.identity < right.identity) return -1;
  if (left.identity > right.identity) return 1;
  return 0;
}

function rewrittenDatasourceSchemas(
  block: TopLevelBlock,
  source: readonly string[],
  target: readonly string[],
): string {
  const maskedBody = commentMaskedBody(block.body);
  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  const encodedSource = source.map((value) => JSON.stringify(value)).join(",");
  const assignment = new RegExp(
    `^${horizontalWhitespace}*schemas${horizontalWhitespace}*=${horizontalWhitespace}*\\[${horizontalWhitespace}*${encodedSource.replaceAll(",", `${horizontalWhitespace}*,${horizontalWhitespace}*`)}${horizontalWhitespace}*\\]${horizontalWhitespace}*$`,
    "gmu",
  );
  const matches = Array.from(maskedBody.matchAll(assignment));
  if (matches.length !== 1 || matches[0]?.index === undefined) {
    throw new PrismaProjectionError(
      "The Prisma datasource does not have the exact reviewed schema boundary.",
    );
  }

  const match = matches[0];
  const start = match.index;
  const end = start + match[0].length;
  const original = block.body.slice(start, end);
  const openingBracket = original.indexOf("[");
  const closingBracket = original.lastIndexOf("]");
  if (openingBracket < 0 || closingBracket <= openingBracket) {
    throw malformedSchema();
  }
  const replacement = `${original.slice(0, openingBracket + 1)}${target
    .map((value) => JSON.stringify(value))
    .join(", ")}${original.slice(closingBracket)}`;
  const body = `${block.body.slice(0, start)}${replacement}${block.body.slice(end)}`;
  const openingBrace = block.canonical.indexOf("{");
  if (openingBrace < 0) throw malformedSchema();
  return `${block.canonical.slice(0, openingBrace + 1)}${body}}`;
}

function introspectedProjectionBlocks(
  topLevelBlocks: readonly TopLevelBlock[],
): readonly IntrospectedProjectionBlock[] {
  const blocks: IntrospectedProjectionBlock[] = [];
  const databaseIdentities = new Set<string>();
  const logicalIdentities = new Set<string>();

  for (const block of topLevelBlocks) {
    if (!projectionBlockKinds.has(block.kind)) continue;
    const maskedBody = commentMaskedBody(block.body);
    if (hasBlockDirective(maskedBody, "ignore")) {
      throw new PrismaProjectionError(
        "Ignored Prisma blocks are not allowed in the checked query projection.",
      );
    }
    if (logicalIdentities.has(block.name)) {
      throw new PrismaProjectionError(
        "The Prisma projection contains a duplicate Client identity.",
      );
    }
    logicalIdentities.add(block.name);

    const databaseSchema = decodedDirective(maskedBody, "schema");
    if (databaseSchema !== "app" && databaseSchema !== "auth") {
      throw new PrismaProjectionError(
        "Every introspected Prisma projection block must map to app or auth.",
      );
    }
    const physicalName = decodedDirective(maskedBody, "map") ?? block.name;
    const databaseIdentity = `${databaseSchema}.${physicalName}`;
    const identity = `${block.kind}:${databaseIdentity}`;
    if (databaseIdentities.has(databaseIdentity)) {
      throw new PrismaProjectionError(
        "The Prisma projection contains a duplicate database identity.",
      );
    }
    databaseIdentities.add(databaseIdentity);
    blocks.push(Object.freeze({ ...block, databaseSchema, identity }));
  }

  return Object.freeze(blocks);
}

function withoutManagedAuthRelation(
  block: IntrospectedProjectionBlock,
): string {
  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  const relation = new RegExp(
    `^${horizontalWhitespace}*users${horizontalWhitespace}+users\\?${horizontalWhitespace}+@relation\\(${horizontalWhitespace}*fields:${horizontalWhitespace}*\\[${horizontalWhitespace}*auth_user_id${horizontalWhitespace}*\\]${horizontalWhitespace}*,${horizontalWhitespace}*references:${horizontalWhitespace}*\\[${horizontalWhitespace}*id${horizontalWhitespace}*\\]${horizontalWhitespace}*,${horizontalWhitespace}*onUpdate:${horizontalWhitespace}*NoAction${horizontalWhitespace}*\\)${horizontalWhitespace}*$`,
    "gmu",
  );
  const maskedBody = commentMaskedBody(block.body);
  const matches = Array.from(maskedBody.matchAll(relation));
  if (matches.length !== 1 || matches[0]?.index === undefined) {
    throw new PrismaProjectionError(
      "The reviewed app.members to auth.users introspection edge is unavailable.",
    );
  }

  const match = matches[0];
  const start = match.index;
  let end = start + match[0].length;
  if (block.body[end] === "\n") end += 1;
  const body = `${block.body.slice(0, start)}${block.body.slice(end)}`;
  const openingBrace = block.canonical.indexOf("{");
  if (openingBrace < 0) throw malformedSchema();
  return `${block.canonical.slice(0, openingBrace + 1)}${body}}`;
}

function modelReferencesTo(
  blocks: readonly IntrospectedProjectionBlock[],
  targetNames: ReadonlySet<string>,
): readonly ModelReference[] {
  const identifier = String.raw`\p{L}(?:\p{L}|[0-9_])*`;
  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  const field = new RegExp(
    `^${horizontalWhitespace}*(?<field>${identifier})${horizontalWhitespace}+(?<type>${identifier})(?<arity>\\?|\\[\\])?(?:${horizontalWhitespace}+.*)?$`,
    "gmu",
  );
  const references: ModelReference[] = [];
  for (const block of blocks) {
    if (block.kind !== "model") continue;
    const maskedBody = commentMaskedBody(block.body);
    for (const match of maskedBody.matchAll(field)) {
      const type = match.groups?.type;
      const fieldName = match.groups?.field;
      const arity = match.groups?.arity ?? "";
      if (
        type !== undefined &&
        fieldName !== undefined &&
        (arity === "" || arity === "?" || arity === "[]") &&
        targetNames.has(type)
      ) {
        references.push(
          Object.freeze({ block, field: fieldName, type, arity }),
        );
      }
    }
  }
  return Object.freeze(references);
}

function correctedInferredManyRelations(block: IntrospectedProjectionBlock): {
  readonly canonical: string;
  readonly correctedCount: number;
  readonly reviewedCount: number;
} {
  if (block.kind !== "model" || block.databaseSchema !== "app") {
    return { canonical: block.canonical, correctedCount: 0, reviewedCount: 0 };
  }
  const corrections = inferredManyRelationCorrections.filter(
    ([model]) => model === block.name,
  );
  if (corrections.length === 0) {
    return { canonical: block.canonical, correctedCount: 0, reviewedCount: 0 };
  }

  const horizontalWhitespace = String.raw`[\t\p{Zs}]`;
  const maskedBody = commentMaskedBody(block.body);
  const alignedField = new RegExp(
    `^${horizontalWhitespace}*(?<field>\\p{L}[\\p{L}0-9_]*?)${horizontalWhitespace}+(?<type>\\p{L}[\\p{L}0-9_]*)(?<arity>\\?|\\[\\])?(?<spacing>${horizontalWhitespace}*)(?<attributes>@(?!@).*)?$`,
    "gmu",
  );
  const alignedFields = Array.from(maskedBody.matchAll(alignedField));
  const maximumTypeWidth = alignedFields.reduce((maximum, match) => {
    const type = match.groups?.type;
    const arity = match.groups?.arity ?? "";
    return type === undefined
      ? maximum
      : Math.max(maximum, type.length + arity.length);
  }, 0);
  const arityReplacements: Array<{
    readonly index: number;
    readonly lineStart: number;
    readonly typeWidth: number;
  }> = [];
  const spacingRemovals: number[] = [];
  let reviewedCount = 0;
  for (const [, field, type] of corrections) {
    const relation = new RegExp(
      `^${horizontalWhitespace}*${field}${horizontalWhitespace}+${type}(?<arity>\\?|\\[\\])(?=${horizontalWhitespace}|$).*$`,
      "gmu",
    );
    const matches = Array.from(maskedBody.matchAll(relation));
    if (matches.length > 1) {
      throw new PrismaProjectionError(
        "The reviewed Prisma relation-cardinality correction is ambiguous.",
      );
    }
    const match = matches[0];
    if (match?.index === undefined) continue;
    reviewedCount += 1;
    const arity = match.groups?.arity;
    const arityOffset = match[0].indexOf(`${type}${arity}`) + type.length;
    if (arityOffset < type.length || (arity !== "?" && arity !== "[]")) {
      throw malformedSchema();
    }
    const afterArity = match.index + arityOffset + arity.length;
    let afterSpacing = afterArity;
    while (block.body[afterSpacing] === " ") afterSpacing += 1;
    if (afterSpacing > afterArity && block.body[afterSpacing] === "@") {
      spacingRemovals.push(afterArity);
    }
    if (arity === "?") {
      arityReplacements.push({
        index: match.index + arityOffset,
        lineStart: match.index,
        typeWidth: type.length + arity.length,
      });
    }
  }

  // Prisma aligns field attributes after the widest type token. When a
  // reviewed ? -> [] correction creates a new widest token, retain the exact
  // formatter projection by shifting every unchanged annotated field once.
  const alignmentGrows = arityReplacements.some(
    ({ typeWidth }) => typeWidth === maximumTypeWidth,
  );
  const correctedLineStarts = new Set(
    arityReplacements.map(({ lineStart }) => lineStart),
  );
  const spacingInsertions = alignmentGrows
    ? alignedFields.flatMap((match): readonly number[] => {
        if (
          match.index === undefined ||
          correctedLineStarts.has(match.index) ||
          match.groups?.attributes === undefined
        ) {
          return [];
        }
        const annotationOffset = match[0].indexOf("@");
        return annotationOffset < 1 ? [] : [match.index + annotationOffset];
      })
    : [];

  let body = block.body;
  const edits = [
    ...(alignmentGrows
      ? spacingInsertions.map((index) => ({ index, insert: " ", remove: 0 }))
      : spacingRemovals.map((index) => ({ index, insert: "", remove: 1 }))),
    ...arityReplacements.map(({ index }) => ({
      index,
      insert: "[]",
      remove: 1,
    })),
  ].sort((left, right) => right.index - left.index);
  for (const { index, insert, remove } of edits) {
    if (remove === 1 && body[index] !== "?" && body[index] !== " ") {
      throw malformedSchema();
    }
    body = `${body.slice(0, index)}${insert}${body.slice(index + remove)}`;
  }
  const openingBrace = block.canonical.indexOf("{");
  if (openingBrace < 0) throw malformedSchema();
  return {
    canonical: `${block.canonical.slice(0, openingBrace + 1)}${body}}`,
    correctedCount: arityReplacements.length,
    reviewedCount,
  };
}

function projectionBlocks(schema: string): readonly ProjectionBlock[] {
  const topLevelBlocks = parsePrismaBlocks(schema);
  verifyScaffolding(topLevelBlocks);

  const blocks: ProjectionBlock[] = [];
  const databaseIdentities = new Set<string>();
  const logicalIdentities = new Set<string>();

  for (const block of topLevelBlocks) {
    if (!projectionBlockKinds.has(block.kind)) continue;
    const maskedBody = commentMaskedBody(block.body);
    if (hasBlockDirective(maskedBody, "ignore")) {
      throw new PrismaProjectionError(
        "Ignored Prisma blocks are not allowed in the checked query projection.",
      );
    }
    if (logicalIdentities.has(block.name)) {
      throw new PrismaProjectionError(
        "The Prisma projection contains a duplicate Client identity.",
      );
    }
    logicalIdentities.add(block.name);

    const databaseSchema = decodedDirective(maskedBody, "schema");
    if (databaseSchema !== "app") {
      throw new PrismaProjectionError(
        "Every Prisma projection block must map to the app schema.",
      );
    }

    const physicalName = decodedDirective(maskedBody, "map") ?? block.name;
    const databaseIdentity = `${databaseSchema}.${physicalName}`;
    const identity = `${block.kind}:${databaseSchema}.${physicalName}`;
    if (databaseIdentities.has(databaseIdentity)) {
      throw new PrismaProjectionError(
        "The Prisma projection contains a duplicate database identity.",
      );
    }
    databaseIdentities.add(databaseIdentity);
    blocks.push(Object.freeze({ ...block, identity }));
  }

  return Object.freeze(blocks.sort(compareIdentity));
}

/**
 * Build the exact disposable pull seed required to observe the intentional
 * app.members foreign key into Supabase-managed Auth. The checked Client
 * projection remains app-only; only the isolated introspection seed is widened.
 */
export function createPrismaMultiSchemaIntrospectionSeed(
  checkedSchema: string,
): string {
  const blocks = parsePrismaBlocks(checkedSchema);
  verifyScaffolding(blocks);
  projectionBlocks(checkedSchema);

  const datasource = blocks.filter(({ kind }) => kind === "datasource");
  if (datasource.length !== 1 || datasource[0] === undefined) {
    throw new PrismaProjectionError(
      "The Prisma query projection must contain one generator and one datasource.",
    );
  }
  const rewritten = blocks.map((block) =>
    block === datasource[0]
      ? rewrittenDatasourceSchemas(block, ["app"], ["app", "auth"])
      : block.canonical,
  );
  return `${rewritten.join("\n\n")}\n`;
}

/**
 * Reduce a pinned `app,auth` enrichment pull back to the reviewed app-only
 * Client projection. Every managed Auth block is removed by its physical
 * schema mapping. The only app metadata removed is Prisma's inferred relation
 * field for the intentional app.members(auth_user_id) -> auth.users(id) FK;
 * the scalar remains queryable and every other app block stays byte-exact.
 */
export function sanitizePrismaMultiSchemaIntrospection(
  introspectedSchema: string,
): string {
  const blocks = parsePrismaBlocks(introspectedSchema);
  verifyScaffolding(blocks);
  const introspected = introspectedProjectionBlocks(blocks);
  const member = introspected.filter(
    ({ identity }) => identity === "model:app.members",
  );
  const authUsers = introspected.filter(
    ({ identity }) => identity === "model:auth.users",
  );
  if (member.length !== 1 || authUsers.length !== 1) {
    throw new PrismaProjectionError(
      "The reviewed app.members to auth.users introspection edge is unavailable.",
    );
  }
  const appModels = introspected.filter(
    ({ databaseSchema, kind }) => databaseSchema === "app" && kind === "model",
  );
  const authModels = introspected.filter(
    ({ databaseSchema, kind }) => databaseSchema === "auth" && kind === "model",
  );
  const appToAuth = modelReferencesTo(
    appModels,
    new Set(authModels.map(({ name }) => name)),
  );
  const authToApp = modelReferencesTo(
    authModels,
    new Set(appModels.map(({ name }) => name)),
  );
  const appEdge = appToAuth[0];
  const authEdge = authToApp[0];
  if (
    appToAuth.length !== 1 ||
    appEdge?.block !== member[0] ||
    appEdge?.field !== "users" ||
    appEdge?.type !== "users" ||
    appEdge?.arity !== "?" ||
    authToApp.length !== 1 ||
    authEdge?.block !== authUsers[0] ||
    authEdge?.field !== "members" ||
    authEdge?.type !== "members" ||
    authEdge?.arity !== "?"
  ) {
    throw new PrismaProjectionError(
      "The reviewed app.members to auth.users introspection edge is unavailable.",
    );
  }

  const datasource = blocks.filter(({ kind }) => kind === "datasource");
  if (datasource.length !== 1 || datasource[0] === undefined) {
    throw new PrismaProjectionError(
      "The Prisma query projection must contain one generator and one datasource.",
    );
  }
  const rewrittenDatasource = rewrittenDatasourceSchemas(
    datasource[0],
    ["app", "auth"],
    ["app"],
  );
  const normalizedRelations = new Map(
    introspected.map(
      (block) =>
        [block.canonical, correctedInferredManyRelations(block)] as const,
    ),
  );
  const reviewedRelationCount = Array.from(normalizedRelations.values()).reduce(
    (count, relation) => count + relation.reviewedCount,
    0,
  );
  const correctedRelationCount = Array.from(
    normalizedRelations.values(),
  ).reduce((count, relation) => count + relation.correctedCount, 0);
  if (
    reviewedRelationCount !== 0 &&
    (reviewedRelationCount !== inferredManyRelationCorrections.length ||
      (correctedRelationCount !== 0 &&
        correctedRelationCount !== inferredManyRelationCorrections.length))
  ) {
    throw new PrismaProjectionError(
      "The reviewed Prisma relation-cardinality correction is incomplete.",
    );
  }
  const byCanonical = new Map(
    introspected.map((block) => [block.canonical, block] as const),
  );
  const sanitized = blocks.flatMap((block): readonly string[] => {
    if (block === datasource[0]) return [rewrittenDatasource];
    if (!projectionBlockKinds.has(block.kind)) return [block.canonical];
    const projection = byCanonical.get(block.canonical);
    if (projection === undefined) throw malformedSchema();
    if (projection.databaseSchema === "auth") return [];
    return projection.identity === "model:app.members"
      ? [withoutManagedAuthRelation(projection)]
      : [
          normalizedRelations.get(projection.canonical)?.canonical ??
            projection.canonical,
        ];
  });
  return `${sanitized.join("\n\n")}\n`;
}

function projectionsMatch(
  left: readonly ProjectionBlock[],
  right: readonly ProjectionBlock[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (block, index) =>
        block.identity === right[index]?.identity &&
        block.canonical === right[index]?.canonical,
    )
  );
}

function withoutProtectedRevision(
  blocks: readonly ProjectionBlock[],
): readonly ProjectionBlock[] {
  const protectedBlocks = blocks.filter(
    ({ identity }) => identity === protectedRevisionIdentity,
  );
  if (protectedBlocks.length !== 1) {
    throw new PrismaProjectionError(
      "Local introspection must contain exactly the protected app.schema_revisions model.",
    );
  }

  return Object.freeze(
    blocks.filter(({ identity }) => identity !== protectedRevisionIdentity),
  );
}

/** Bounded, schema-only coordinates for diagnosing a failed exact comparison. */
export function prismaProjectionDifferenceCoordinates(
  checkedSchema: string,
  firstEnrichedLiveSchema: string,
  secondEnrichedLiveSchema: string,
): readonly string[] {
  const checked = projectionBlocks(checkedSchema);
  const first = projectionBlocks(firstEnrichedLiveSchema);
  const second = projectionBlocks(secondEnrichedLiveSchema);
  const checkedIdentities = new Set(checked.map((block) => block.identity));
  const repeated = !projectionsMatch(first, second);
  const left = repeated ? first : checked;
  const right = repeated ? second : withoutProtectedRevision(first);
  const rightByIdentity = new Map(
    right.map((block) => [block.identity, block]),
  );
  const leftByIdentity = new Map(left.map((block) => [block.identity, block]));
  const coordinates: string[] = [];
  const safeName = (value: string): string =>
    /^[A-Za-z_][A-Za-z_0-9]{0,62}$/u.test(value) ? value : "redacted";
  const safeIdentity = (value: string): string => {
    if (!checkedIdentities.has(value)) return "unreviewed_block";
    const match = /^(model|view|enum):app\.(.+)$/u.exec(value);
    return match === null
      ? "redacted"
      : `${match[1]}:app.${safeName(match[2] ?? "")}`;
  };
  const lineKey = (line: string | undefined): string => {
    if (line === undefined) return "absent";
    const trimmed = line.trim();
    const match = /^(?:@@?[A-Za-z_][A-Za-z_0-9]*|[A-Za-z_][A-Za-z_0-9]*)/u.exec(
      trimmed,
    );
    return safeName(match?.[0]?.replace(/^@+/u, "") ?? "redacted");
  };
  const lineDetails = (
    line: string | undefined,
    includeCheckedFieldName: boolean,
  ): string => {
    if (line === undefined) return "absent";
    const masked = line.replace(/"(?:\\.|[^"\\])*"/gu, '""');
    const deleteAction =
      /\bonDelete:\s*(Cascade|Restrict|NoAction|SetNull|SetDefault)\b/u.exec(
        masked,
      )?.[1];
    const updateAction =
      /\bonUpdate:\s*(Cascade|Restrict|NoAction|SetNull|SetDefault)\b/u.exec(
        masked,
      )?.[1];
    const allowedDirectives = new Set([
      "id",
      "unique",
      "index",
      "fulltext",
      "relation",
      "default",
      "map",
      "schema",
      "db",
      "updatedAt",
      "ignore",
      "check",
      "raw",
    ]);
    const directives = Array.from(
      masked.matchAll(/@@?([A-Za-z_][A-Za-z_0-9]*)/gu),
      (match) => match[1] ?? "",
    )
      .filter((directive) => allowedDirectives.has(directive))
      .slice(0, 8);
    const fieldType = /^\s*\S+\s+(\S+)/u.exec(masked)?.[1];
    const arity = fieldType?.endsWith("[]")
      ? "many"
      : fieldType?.endsWith("?")
        ? "optional"
        : fieldType === undefined
          ? "none"
          : "required";
    return `key=${includeCheckedFieldName ? lineKey(masked) : "unreviewed"},arity=${arity},directives=${directives.join("+") || "none"},delete=${deleteAction ?? "default"},update=${updateAction ?? "default"}`;
  };

  for (const block of left) {
    if (coordinates.length >= 8) break;
    const counterpart = rightByIdentity.get(block.identity);
    if (counterpart === undefined) {
      coordinates.push(`${safeIdentity(block.identity)}:missing_live`);
      continue;
    }
    if (block.canonical === counterpart.canonical) continue;
    const leftLines = block.canonical.split("\n");
    const rightLines = counterpart.canonical.split("\n");
    const firstDifference = Array.from(
      { length: Math.max(leftLines.length, rightLines.length) },
      (_, index) => index,
    ).find(
      (index) =>
        leftLines[index]?.trim().replace(/\s+/gu, " ") !==
        rightLines[index]?.trim().replace(/\s+/gu, " "),
    );
    if (firstDifference === undefined) {
      coordinates.push(`${safeIdentity(block.identity)}:formatting_only`);
    } else {
      const lineNumber = firstDifference + 1;
      coordinates.push(
        `${safeIdentity(block.identity)}:line=${lineNumber}:checked(${lineDetails(leftLines[firstDifference], !repeated)}):live(${lineDetails(rightLines[firstDifference], false)})`,
      );
    }
  }
  for (const block of right) {
    if (coordinates.length >= 8) break;
    if (!leftByIdentity.has(block.identity)) {
      coordinates.push(`${safeIdentity(block.identity)}:missing_checked`);
    }
  }
  return Object.freeze(coordinates);
}

/**
 * Compares schemas that the repository-pinned Prisma CLI has already accepted
 * and formatted. Both live schemas must come from independent relational
 * re-introspection runs seeded from the exact checked schema. Callers must not
 * use `db pull --force` or a scaffold-only schema: those modes discard reviewed
 * Client mappings and metadata that this exact query-projection contract keeps.
 *
 * This bounded parser verifies the comparison boundary; it is not a complete
 * Prisma Schema Language validator. The activating caller must prove the input
 * provenance above before invoking it.
 */
export function verifyPrismaProjection(
  checkedSchema: string,
  firstEnrichedLiveSchema: string,
  secondEnrichedLiveSchema: string,
): void {
  const checked = projectionBlocks(checkedSchema);
  if (checked.some(({ identity }) => identity === protectedRevisionIdentity)) {
    throw new PrismaProjectionError(
      "The protected revision table must not be exposed through Prisma Client.",
    );
  }

  const firstLive = projectionBlocks(firstEnrichedLiveSchema);
  const secondLive = projectionBlocks(secondEnrichedLiveSchema);
  if (!projectionsMatch(firstLive, secondLive)) {
    throw new PrismaProjectionError(
      "Repeated Prisma introspection produced different query projections.",
    );
  }

  if (!projectionsMatch(checked, withoutProtectedRevision(firstLive))) {
    throw new PrismaProjectionError(
      "The checked Prisma query projection does not match the migrated app schema.",
    );
  }
}
