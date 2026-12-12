import assert from "node:assert/strict";
import test from "node:test";

import {
  createPrismaMultiSchemaIntrospectionSeed,
  parsePrismaBlocks,
  prismaProjectionDifferenceCoordinates,
  PrismaProjectionError,
  sanitizePrismaMultiSchemaIntrospection,
  verifyPrismaProjection,
} from "./prisma-projection.js";

test("projection diagnostics bound differences and redact unreviewed names and literals", () => {
  const models = Array.from(
    { length: 12 },
    (_, index) =>
      `model Checked${index} {\n  id String @id\n  label String\n  @@schema("app")\n}`,
  );
  const liveModels = Array.from(
    { length: 12 },
    (_, index) =>
      `model Checked${index} {\n  id String @id\n  label String? @default("postgresql://secret@host/@Cascade")\n  @@schema("app")\n}`,
  );
  const checked = `${scaffolding}\n\n${models.join("\n\n")}\n`;
  const live = `${scaffolding}\n\n${protectedRevision}\n\n${liveModels.join("\n\n")}\n\nmodel UnreviewedSecret {\n  id String @id\n  @@schema("app")\n}\n`;
  const differences = prismaProjectionDifferenceCoordinates(
    checked,
    live,
    live,
  );

  assert.equal(differences.length, 8);
  assert.match(differences[0] ?? "", /model:app\.Checked0:line=3/u);
  assert.match(differences[0] ?? "", /arity=required.*arity=optional/u);
  assert.doesNotMatch(
    differences.join("\n"),
    /postgresql|secret|UnreviewedSecret|Cascade/u,
  );
});

test("projection diagnostics label whitespace-only differences explicitly", () => {
  const checked = `${scaffolding}\n\n${widget}\n`;
  const live = `${scaffolding}\n\n${protectedRevision}\n\n${widget.replace("id    String", "id String")}\n`;
  assert.deepEqual(prismaProjectionDifferenceCoordinates(checked, live, live), [
    "model:app.widgets:formatting_only",
  ]);
});

const scaffolding = `generator client {
  provider = "prisma-client"
}

datasource db {
  provider = "postgresql"
  schemas  = ["app"]
}`;

const protectedRevision = `model SchemaRevision {
  revision               String   @id
  appliedAt              DateTime @map("applied_at")
  releaseSha             String?  @map("release_sha")
  minimumRuntimeRevision String   @map("minimum_runtime_revision")

  @@map("schema_revisions")
  @@schema("app")
}`;

const widget = `model Widget {
  id    String  @id
  label String?

  @@map("widgets")
  @@schema("app")
}`;

const widgetView = `view WidgetSummary {
  id String @id

  @@map("widget_summaries")
  @@schema("app")
}`;

const widgetState = `enum WidgetState {
  active
  archived

  @@map("widget_states")
  @@schema("app")
}`;

const memberWithManagedAuthRelation = `model members {
  id           String  @id @db.Uuid
  auth_user_id String? @unique @db.Uuid
  users        users?  @relation(fields: [auth_user_id], references: [id], onUpdate: NoAction)

  @@schema("app")
}`;

const memberWithoutManagedAuthRelation = `model members {
  id           String  @id @db.Uuid
  auth_user_id String? @unique @db.Uuid

  @@schema("app")
}`;

const authUsers = `model users {
  id      String   @id @db.Uuid
  members members?

  @@schema("auth")
}`;

const authSessions = `model sessions {
  id      String @id @db.Uuid
  user_id String @db.Uuid

  @@schema("auth")
}`;

const authAssuranceLevel = `enum assurance_level {
  aal1
  aal2

  @@schema("auth")
}`;

const inferredManyRelationFixture = `model sequence_enrollments {
  sequence_send_plans sequence_send_plans?
  @@schema("app")
}

model campaign_versions {
  campaigns_campaigns_current_version_id_id_company_idTocampaign_versions  campaigns?
  campaigns_campaigns_launched_version_id_id_company_idTocampaign_versions campaigns?

  @@schema("app")
}

model roles {
  campaigns                      campaigns?
  sourcing_runs                  sourcing_runs?
  autonomous_sourcing_exclusions autonomous_sourcing_exclusions?

  @@schema("app")
}

model sourcing_runs {
  other_sourcing_runs_sourcing_runs_parent_run_idTosourcing_runs sourcing_runs?

  @@schema("app")
}

model candidate_state_events {
  candidacies_candidacies_current_state_event_id_idTocandidate_state_events candidacies?

  @@schema("app")
}

model candidate_evaluations {
  candidacies candidacies?

  @@schema("app")
}

model company_brain_versions {
  company_brains_company_brains_current_version_id_idTocompany_brain_versions company_brains?

  @@schema("app")
}

model context_brain_versions {
  context_brains_context_brains_current_version_id_idTocontext_brain_versions context_brains?
  context_brain_builds_context_brain_builds_previous_version_id_brain_idTocontext_brain_versions context_brain_builds?
  context_brain_builds_context_brain_builds_version_id_brain_idTocontext_brain_versions context_brain_builds?

  @@schema("app")
}

model context_brains {
  context_brain_builds_context_brain_builds_brain_id_company_id_scopeTocontext_brains context_brain_builds?
  context_brain_builds_context_brain_builds_brain_id_role_idTocontext_brains context_brain_builds?

  @@schema("app")
}

model context_items {
  context_item_extractions context_item_extractions?

  @@schema("app")
}

model person_profile_snapshots {
  people_people_current_profile_snapshot_id_idToperson_profile_snapshots people?
  person_career_facts person_career_facts?

  @@schema("app")
}

model people {
  person_profile_refreshes person_profile_refreshes?

  @@schema("app")
}

model sourcing_run_results {
  id             String @id
  review_actions review_actions?
  candidate_evaluations_candidate_evaluations_sourcing_run_result_id_role_id_person_id_profile_snapshot_id_strategy_version_idTosourcing_run_results candidate_evaluations? @relation("candidate_evaluations_sourcing_run_result_id_role_id_person_id_profile_snapshot_id_strategy_version_idTosourcing_run_results")
  unrelated_evaluations candidate_evaluations?

  @@schema("app")
}

model role_brain_versions {
  role_brains_role_brains_current_version_id_idTorole_brain_versions         role_brains?
  role_brains_role_brains_latest_approved_version_id_idTorole_brain_versions role_brains?

  @@schema("app")
}

model job_description_versions {
  roles_roles_current_job_description_id_idTojob_description_versions roles?

  @@schema("app")
}

model strategy_versions {
  strategies_strategies_current_version_id_idTostrategy_versions         strategies?
  strategies_strategies_latest_approved_version_id_idTostrategy_versions strategies?

  @@schema("app")
}

model feedback_events {
  submission_decisions submission_decisions?

  @@schema("app")
}

model candidacies {
  submissions submissions?

  @@schema("app")
}

model local_outreach_acceptance_recipients {
  local_outreach_acceptance_effects local_outreach_acceptance_effects?

  @@schema("app")
}

model conversations {
  submissions_submissions_slack_conversation_id_company_id_role_id_candidacy_idToconversations submissions?

  @@schema("app")
}

model message_drafts {
  submissions_submissions_source_draft_id_company_id_role_id_candidacy_idTomessage_drafts submissions?

  @@schema("app")
}

model reply_label_events {
  reply_label_event_notes reply_label_event_notes?

  @@schema("app")
}

model companies {
  slack_channel_requests slack_channel_requests?
  slack_channels         slack_channels?

  @@schema("app")
}

model autonomous_sourcing_results {
  autonomous_sourcing_review_decisions_autonomous_sourcing_review_decisions_result_id_role_idToautonomous_sourcing_results   autonomous_sourcing_review_decisions?
  autonomous_sourcing_review_decisions_autonomous_sourcing_review_decisions_result_id_person_idToautonomous_sourcing_results autonomous_sourcing_review_decisions?

  @@schema("app")
}

model autonomous_sourcing_judgements {
  autonomous_sourcing_review_decisions autonomous_sourcing_review_decisions?

  @@schema("app")
}

model autonomous_sourcing_review_decisions {
  other_autonomous_sourcing_review_decisions autonomous_sourcing_review_decisions?

  @@schema("app")
}

model autonomous_sourcing_target_companies {
  autonomous_sourcing_exclusions autonomous_sourcing_exclusions?

  @@schema("app")
}

model autonomous_sourcing_learning_versions {
  autonomous_sourcing_cycles    autonomous_sourcing_cycles?
  autonomous_sourcing_learnings autonomous_sourcing_learnings?

  @@schema("app")
}`;

function schema(...blocks: readonly string[]): string {
  return `${scaffolding}${blocks.length === 0 ? "" : `\n\n${blocks.join("\n\n")}`}\n`;
}

function verify(checked: string, live: string, repeatedLive = live): void {
  verifyPrismaProjection(checked, live, repeatedLive);
}

test("widens only the disposable introspection seed to app and auth", () => {
  const checked = schema(widget, widgetState);
  const seed = createPrismaMultiSchemaIntrospectionSeed(checked);

  assert.equal(seed, checked.replace('["app"]', '["app", "auth"]'));
  assert.equal(checked.includes('schemas  = ["app", "auth"]'), false);
});

test("reduces multi-schema introspection to the exact app projection", () => {
  const raw = schema(
    protectedRevision,
    memberWithManagedAuthRelation,
    widget,
    authUsers,
    authSessions,
    authAssuranceLevel,
  ).replace('["app"]', '["app", "auth"]');

  const sanitized = sanitizePrismaMultiSchemaIntrospection(raw);

  assert.equal(
    sanitized,
    schema(protectedRevision, memberWithoutManagedAuthRelation, widget),
  );
  assert.match(sanitized, /auth_user_id String\? @unique @db[.]Uuid/u);
  assert.doesNotMatch(sanitized, /@@schema\("auth"\)/u);
  assert.doesNotMatch(sanitized, /users\s+users\?/u);
  assert.doesNotThrow(() =>
    verify(
      schema(memberWithoutManagedAuthRelation, widget),
      sanitized,
      sanitized,
    ),
  );
});

test("never hides another app change while reducing managed auth", () => {
  const changedWidget = widget.replace("label String?", "label Int?");
  const raw = schema(
    protectedRevision,
    memberWithManagedAuthRelation,
    changedWidget,
    authUsers,
  ).replace('["app"]', '["app", "auth"]');

  const sanitized = sanitizePrismaMultiSchemaIntrospection(raw);

  assert.match(sanitized, /label Int\?/u);
  assert.throws(() =>
    verify(
      schema(memberWithoutManagedAuthRelation, widget),
      sanitized,
      sanitized,
    ),
  );
});

test("normalizes every reviewed many-side relation including historical sourcing runs", () => {
  const raw = schema(
    protectedRevision,
    memberWithManagedAuthRelation,
    inferredManyRelationFixture,
    authUsers,
  ).replace('["app"]', '["app", "auth"]');

  const sanitized = sanitizePrismaMultiSchemaIntrospection(raw);

  assert.match(sanitized, /sourcing_runs\s+sourcing_runs\[\]/u);
  assert.match(
    sanitized,
    /other_sourcing_runs_sourcing_runs_parent_run_idTosourcing_runs\s+sourcing_runs\[\]/u,
  );
  assert.match(sanitized, /sequence_send_plans\s+sequence_send_plans\[\]/u);
  assert.match(
    sanitized,
    /model people \{\n\s+person_profile_refreshes\s+person_profile_refreshes\[\]/u,
  );
  assert.match(
    sanitized,
    /reply_label_event_notes\s+reply_label_event_notes\[\]/u,
  );
  assert.match(sanitized, /slack_channels\s+slack_channels\[\]/u);
  assert.match(
    sanitized,
    /result_id_role_idToautonomous_sourcing_results\s+autonomous_sourcing_review_decisions\[\]/u,
  );
  assert.match(
    sanitized,
    /other_autonomous_sourcing_review_decisions\s+autonomous_sourcing_review_decisions\[\]/u,
  );
  assert.match(
    sanitized,
    /model autonomous_sourcing_target_companies \{\n\s+autonomous_sourcing_exclusions\s+autonomous_sourcing_exclusions\[\]/u,
  );
  assert.match(
    sanitized,
    /model autonomous_sourcing_learning_versions \{\n\s+autonomous_sourcing_cycles\s+autonomous_sourcing_cycles\[\]\n\s+autonomous_sourcing_learnings\s+autonomous_sourcing_learnings\[\]/u,
  );
  assert.match(
    sanitized,
    /model sourcing_run_results \{\n\s+id\s+String\s+@id/u,
  );
  assert.match(
    sanitized,
    /candidate_evaluations_candidate_evaluations_sourcing_run_result_id_role_id_person_id_profile_snapshot_id_strategy_version_idTosourcing_run_results\s+candidate_evaluations\[\]/u,
  );
  assert.doesNotMatch(sanitized, /sourcing_runs\s+sourcing_runs\?/u);
  assert.match(sanitized, /unrelated_evaluations\s+candidate_evaluations\?/u);
  assert.match(
    sanitized,
    /context_brains_context_brains_current_version_id_idTocontext_brain_versions\s+context_brains\[\]/u,
  );
  assert.match(
    sanitized,
    /context_item_extractions\s+context_item_extractions\[\]/u,
  );
  assert.match(
    sanitized,
    /context_brain_builds_context_brain_builds_previous_version_id_brain_idTocontext_brain_versions\s+context_brain_builds\[\]/u,
  );
  assert.match(
    sanitized,
    /context_brain_builds_context_brain_builds_version_id_brain_idTocontext_brain_versions\s+context_brain_builds\[\]/u,
  );
  assert.match(
    sanitized,
    /context_brain_builds_context_brain_builds_brain_id_company_id_scopeTocontext_brains\s+context_brain_builds\[\]/u,
  );
  assert.match(
    sanitized,
    /context_brain_builds_context_brain_builds_brain_id_role_idTocontext_brains\s+context_brain_builds\[\]/u,
  );
  assert.equal(
    Array.from(sanitized.matchAll(/^\s+\w+\s+\w+\[\]\s*$/gmu)).length,
    40,
  );
  const checked = sanitized.replace(`${protectedRevision}\n\n`, "");
  assert.doesNotThrow(() => verify(checked, sanitized, sanitized));
  assert.throws(
    () =>
      verify(
        checked,
        sanitized,
        sanitized.replace(
          /(unrelated_evaluations\s+candidate_evaluations)\?/u,
          "$1[]",
        ),
      ),
    /Repeated Prisma introspection/u,
  );
});

test("requires exactly the reviewed active app/Auth relation edge", () => {
  const base = schema(
    protectedRevision,
    memberWithManagedAuthRelation,
    authUsers,
  ).replace('["app"]', '["app", "auth"]');
  const invalid = [
    base.replace(
      "  users        users?  @relation(fields: [auth_user_id], references: [id], onUpdate: NoAction)\n",
      "  /// users users? @relation(fields: [auth_user_id], references: [id], onUpdate: NoAction)\n",
    ),
    base.replace("  members members?\n", "  /// members members?\n"),
    base.replace(
      "  members members?\n",
      "  members members?\n  members members?\n",
    ),
    base.replace(
      "  members members?\n",
      "  members members?\n  other_members members?\n",
    ),
    base.replace("fields: [auth_user_id]", "fields: [id]"),
    base.replace('@@schema("auth")', '@@schema("private")'),
    `${base}\nmodel campaign_versions {
  id                                                                      String      @id
  campaigns_campaigns_current_version_id_id_company_idTocampaign_versions campaigns?

  @@schema("app")
}\n`,
  ];

  for (const candidate of invalid) {
    assert.throws(
      () => sanitizePrismaMultiSchemaIntrospection(candidate),
      PrismaProjectionError,
    );
  }
});

test("requires the exact ordered multi-schema datasource boundary", () => {
  const base = schema(
    protectedRevision,
    memberWithManagedAuthRelation,
    authUsers,
  ).replace('["app"]', '["app", "auth"]');
  const invalid = [
    base.replace('["app", "auth"]', '["auth", "app"]'),
    base.replace('  schemas  = ["app", "auth"]\n', ""),
    base.replace(
      '  schemas  = ["app", "auth"]\n',
      '  schemas  = ["app", "auth"]\n  schemas  = ["app", "auth"]\n',
    ),
  ];

  for (const candidate of invalid) {
    assert.throws(
      () => sanitizePrismaMultiSchemaIntrospection(candidate),
      PrismaProjectionError,
    );
  }
});

test("parses formatted blocks without trusting braces in strings or comments", () => {
  const input = `// leading comment\r\n${scaffolding.replaceAll("\n", "\r\n")}\r\n\r\n/** top-level } comment */\r\nmodel ÜWidget {\r\n  /** } " // @@schema("private") */\r\n  id String @default("a } \\\"quoted\\\" value")\r\n  @@map("widgets")\r\n  @@schema("app")\r\n}\r\n`;

  const blocks = parsePrismaBlocks(input);

  assert.deepEqual(
    blocks.map(({ kind, name }) => ({ kind, name })),
    [
      { kind: "generator", name: "client" },
      { kind: "datasource", name: "db" },
      { kind: "model", name: "ÜWidget" },
    ],
  );
  assert.equal(blocks[2]?.canonical.includes("\r"), false);
  assert.equal(Object.isFrozen(blocks), true);
  assert.equal(Object.isFrozen(blocks[0]), true);
});

test("accepts pinned Prisma Unicode identifiers and space separators", () => {
  const blocks = parsePrismaBlocks(
    `model\u00A0用户\u00A0{}\nview 𐐀Widget {}\nenum État_2 { active }\n`,
  );

  assert.deepEqual(
    blocks.map(({ kind, name }) => ({ kind, name })),
    [
      { kind: "model", name: "用户" },
      { kind: "view", name: "𐐀Widget" },
      { kind: "enum", name: "État_2" },
    ],
  );
});

test("accepts pinned raw generator and datasource identifiers", () => {
  const blocks = parsePrismaBlocks(
    schema().replace("client", "1client-gen").replace("db {", "app-db {"),
  );

  assert.deepEqual(
    blocks.map(({ kind, name }) => ({ kind, name })),
    [
      { kind: "generator", name: "1client-gen" },
      { kind: "datasource", name: "app-db" },
    ],
  );
});

test("accepts a model-free checked projection and removes only the protected revision", () => {
  assert.doesNotThrow(() => verify(schema(), schema(protectedRevision)));

  const introspectedRevision = protectedRevision
    .replace("model SchemaRevision", "model schema_revisions")
    .replace('\n  @@map("schema_revisions")', "");
  assert.doesNotThrow(() => verify(schema(), schema(introspectedRevision)));
});

test("accepts mapped app models, views, and enums independent of top-level order", () => {
  const checked = schema(widget, widgetView, widgetState);
  const live = `${widgetState}\n\n${protectedRevision}\n\n${scaffolding}\n\n${widgetView}\n\n${widget}\n`;

  assert.doesNotThrow(() => verify(checked, live));
});

test("normalizes line endings but treats projection formatting as an exact contract", () => {
  const checked = schema(widget);
  const live = schema(protectedRevision, widget).replaceAll("\n", "\r\n");
  assert.doesNotThrow(() => verify(checked, live));

  const differentlyFormatted = checked.replace("id    String", "id String");
  assert.throws(
    () => verify(differentlyFormatted, live),
    PrismaProjectionError,
  );
});

test("rejects missing, changed, and unexpected query projection blocks", () => {
  const checked = schema(widget);
  const live = schema(protectedRevision, widget);

  assert.throws(() => verify(checked, schema(protectedRevision)));
  assert.throws(() =>
    verify(
      checked,
      schema(protectedRevision, widget.replace("label String?", "label Int?")),
    ),
  );
  assert.throws(() => verify(schema(), live));
});

test("rejects field and enum-value ordering drift", () => {
  const checkedModel = schema(widget);
  const reorderedModel = widget.replace(
    "id    String  @id\n  label String?",
    "label String?\n  id    String  @id",
  );
  assert.throws(() =>
    verify(checkedModel, schema(protectedRevision, reorderedModel)),
  );

  const checkedEnum = schema(widgetState);
  const reorderedEnum = widgetState.replace(
    "active\n  archived",
    "archived\n  active",
  );
  assert.throws(() =>
    verify(checkedEnum, schema(protectedRevision, reorderedEnum)),
  );
});

test("requires exactly one live protected revision and forbids it in checked Client schema", () => {
  assert.throws(() => verify(schema(), schema()), /exactly the protected/u);
  assert.throws(() =>
    verify(
      schema(),
      schema(
        protectedRevision,
        protectedRevision.replace("SchemaRevision", "RevisionAlias"),
      ),
    ),
  );
  assert.throws(
    () => verify(schema(protectedRevision), schema(protectedRevision)),
    /must not be exposed/u,
  );
});

test("recognizes the protected revision by physical identity rather than decoy text", () => {
  const decoy = `model SchemaRevision {
  id   String @id
  note String @default("app.schema_revisions")

  @@map("revision_decoy")
  @@schema("app")
}`;
  const introspectedRevision = protectedRevision
    .replace("model SchemaRevision", "model schema_revisions")
    .replace('\n  @@map("schema_revisions")', "");

  assert.doesNotThrow(() =>
    verify(schema(decoy), schema(decoy, introspectedRevision)),
  );
});

test("rejects ignored, non-app, and unmapped projection blocks", () => {
  const ignored = widget.replace(
    '  @@map("widgets")',
    '  @@ignore\n  @@map("widgets")',
  );
  const privateModel = widget.replace('@@schema("app")', '@@schema("private")');
  const missingSchema = widget.replace('\n  @@schema("app")', "");

  for (const invalid of [ignored, privateModel, missingSchema]) {
    assert.throws(() => verify(schema(invalid), schema(protectedRevision)));
  }
});

test("rejects duplicate physical identities across projection block kinds", () => {
  const duplicateView = widgetView.replace("widget_summaries", "widgets");

  assert.throws(
    () => verify(schema(widget, duplicateView), schema(protectedRevision)),
    /duplicate database identity/u,
  );
});

test("rejects duplicate Prisma Client identities with different mappings", () => {
  const duplicateLogicalModel = widget.replace(
    '@@map("widgets")',
    '@@map("other_widgets")',
  );

  assert.throws(
    () =>
      verify(schema(widget, duplicateLogicalModel), schema(protectedRevision)),
    /duplicate Client identity/u,
  );
});

test("rejects malformed and repeated database mapping directives", () => {
  const invalidBlocks = [
    widget.replace('@@map("widgets")', "@@map(widgets)"),
    widget.replace('@@map("widgets")', '@@map("widgets") trailing'),
    widget.replace('@@map("widgets")', '@@map("")'),
    widget.replace('@@map("widgets")', '@@map("bad\\u0000name")'),
    widget.replace('@@map("widgets")', '@@map("one")\n  @@map("two")'),
    widget.replace('@@map("widgets")', '@@map("one")\n  @@map(name: "two")'),
    widget.replace('@@schema("app")', "@@schema(app)"),
    widget.replace('@@schema("app")', '@@schema(name: "app")'),
    widget.replace('@@schema("app")', '@@schema("app")\n  @@schema("app")'),
  ];

  for (const invalid of invalidBlocks) {
    assert.throws(
      () => verify(schema(invalid), schema(protectedRevision)),
      /invalid database mapping|map to the app schema/u,
    );
  }
});

test("accepts named maps and ignores trailing comments while decoding directives", () => {
  const commented = widget
    .replace(
      '@@map("widgets")',
      '@@map(name: "widgets") /** physical relation */',
    )
    .replace('@@schema("app")', '@@schema("app") /* query boundary */');

  assert.doesNotThrow(() =>
    verify(schema(commented), schema(protectedRevision, commented)),
  );
});

test("preserves U+FEFF inside a pinned-valid mapped database identifier", () => {
  const mapped = widget.replace("widgets", "wid\uFEFFgets");

  assert.doesNotThrow(() =>
    verify(schema(mapped), schema(protectedRevision, mapped)),
  );
});

test("does not treat mapping directives inside block comments as active", () => {
  const commented = widget.replace(
    '  @@map("widgets")',
    `  /**
   * @@map("decoy")
   * @@schema("private") }
   */
  @@map("widgets")`,
  );

  assert.doesNotThrow(() =>
    verify(schema(commented), schema(protectedRevision, commented)),
  );
});

test("requires one generator and datasource in every input", () => {
  const withoutGenerator = schema().replace(
    /generator client \{[^}]*\}\n\n/su,
    "",
  );
  const duplicateDatasource = `${schema()}\n${scaffolding.slice(scaffolding.indexOf("datasource"))}\n`;

  for (const invalid of ["\n", withoutGenerator, duplicateDatasource]) {
    assert.throws(
      () => verify(invalid, schema(protectedRevision)),
      /one generator and one datasource/u,
    );
  }
});

test("rejects repeated introspection when the live query projection is nondeterministic", () => {
  assert.throws(
    () =>
      verify(
        schema(widget),
        schema(protectedRevision, widget),
        schema(
          protectedRevision,
          widget.replace("label String?", "label String"),
        ),
      ),
    /Repeated Prisma introspection/u,
  );
});

test("requires enrichment pulls rather than neutral or forced introspection", () => {
  const neutralWidget = widget
    .replace("model Widget", "model widgets")
    .replace('\n  @@map("widgets")', "");

  assert.throws(
    () => verify(schema(widget), schema(protectedRevision, neutralWidget)),
    /does not match the migrated app schema/u,
  );
});

test("rejects malformed, unsupported, and bounded parser inputs with a fixed error", () => {
  const sensitive = "postgresql://admin:do-not-print@example.invalid/database";
  const invalidInputs = [
    "",
    "model",
    "model Widget",
    "model Widget {",
    'model Widget { value String @default("unterminated) }',
    "model Widget { /* unterminated }",
    "model Widget {} trailing",
    "type Composite {}",
    "model _Widget {}",
    "generator client {\f}",
    `generator client {}\u0000${sensitive}`,
    `\uFEFFgenerator client {}${sensitive}`,
    `generator client {}\uFEFF${sensitive}`,
    " ".repeat(4 * 1024 * 1024 + 1),
  ];

  for (const invalid of invalidInputs) {
    let failure: unknown;
    try {
      parsePrismaBlocks(invalid);
    } catch (error) {
      failure = error;
    }
    assert.ok(failure instanceof PrismaProjectionError);
    assert.equal(
      failure.message,
      "The formatted Prisma schema could not be verified safely.",
    );
    assert.equal(failure.message.includes(sensitive), false);
  }
});

test("bounds the number of parsed top-level blocks", () => {
  const tooManyBlocks = Array.from(
    { length: 10_001 },
    (_, index) => `model M${index} {}`,
  ).join("\n");

  assert.throws(
    () => parsePrismaBlocks(tooManyBlocks),
    /could not be verified safely/u,
  );
});

test("rejects a near-limit repeated directive set without retaining every match", () => {
  const repeatedMappings = '  @@map("widgets")\n'.repeat(150_000);
  const invalid = schema(`model Widget {
  id String @id
${repeatedMappings}  @@schema("app")
}`);

  assert.ok(invalid.length < 4 * 1024 * 1024);
  assert.throws(
    () => verify(invalid, schema(protectedRevision)),
    /invalid database mapping/u,
  );
});
