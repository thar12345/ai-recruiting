import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePrismaBlocks,
  PrismaProjectionError,
  verifyPrismaProjection,
} from "./prisma-projection.js";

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

function schema(...blocks: readonly string[]): string {
  return `${scaffolding}${blocks.length === 0 ? "" : `\n\n${blocks.join("\n\n")}`}\n`;
}

function verify(checked: string, live: string, repeatedLive = live): void {
  verifyPrismaProjection(checked, live, repeatedLive);
}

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
