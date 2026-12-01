import ts from "typescript";

export type V2BoundarySource = {
  /** Path relative to `apps/web/src`, with forward slashes. */
  path: string;
  source: string;
};

export type V2BoundaryIssueCode =
  | "action-export"
  | "action-header"
  | "action-zod"
  | "boundary-extension"
  | "boundary-guard-import"
  | "boundary-placement"
  | "computed-import"
  | "data-export"
  | "data-header"
  | "directive"
  | "import-not-allowed"
  | "loader-value-import"
  | "network-client"
  | "route-handler"
  | "sample-data-import"
  | "unguarded-export";

export type V2BoundaryIssue = {
  code: V2BoundaryIssueCode;
  message: string;
  path: string;
};

type FileKind =
  "actions" | "boundary-test" | "data" | "other" | "page" | "test";

type ImportRecord = {
  specifier: string;
  typeOnly: boolean;
};

const allowedPackages = [
  /^react$/u,
  /^next(?:\/.+)?$/u,
  /^next-intl(?:\/server)?$/u,
  /^next-themes$/u,
  /^lucide-react$/u,
  /^@base-ui\/react\/[\w-]+$/u,
  /^class-variance-authority$/u,
  /^zod$/u,
];
const allowedAliases = [
  /^@\/features\/v2\/.+/u,
  /^@\/components\/ui\/.+/u,
  /^@\/components\/product\/(?:provena-mark|theme-menu-group)$/u,
  /^@\/components\/document-title$/u,
  /^@\/design-system\/environment-accent$/u,
  /^@\/lib\/utils$/u,
];
const allowedForTests = [
  /^vitest$/u,
  /^@testing-library\/.+/u,
  /^node:.+/u,
  /^@\/test\/.+/u,
];
const allowedForBoundaryFiles = [
  /^server-only$/u,
  /^node:crypto$/u,
  /^@provena\/application$/u,
  /^@provena\/config\/web-server$/u,
  /^@provena\/database$/u,
  /^@provena\/domain$/u,
  /^@provena\/contracts$/u,
  /^@\/lib\/auth\/require-member$/u,
  /^@\/server\/a2-outbox-wake$/u,
];
const allowedForPages = [/^@\/lib\/auth\/require-member$/u];
// The one place a v2 file may name the proxy: it proves the proxy gates /v2.
const proxyGatingTestPath = "features/v2/route-gating.test.ts";
const allowedForProxyGatingTest = [
  /^@\/proxy$/u,
  /^@\/lib\/supabase\/proxy-session$/u,
];

const v2Roots = ["app/v2/", "features/v2/"];
const messagesFilePath = "../messages/en.json";
const previewOnlyAreas = new Set(["kit", "sample-data"]);
const sampleDataRoot = "features/v2/sample-data";
const networkIdentifiers = new Set([
  "EventSource",
  "WebSocket",
  "XMLHttpRequest",
  "fetch",
  "sendBeacon",
]);
const mockCallNames = new Set(["doMock", "importActual", "importMock", "mock"]);
const guardName = "requireActiveMember";

const boundaryFileName = /-(?:actions|data)\.tsx?$/u;
const boundaryModulePath =
  /^features\/v2\/([^/]+)\/[a-z][a-z0-9-]*-(actions|data)$/u;

function isTestPath(file: string): boolean {
  return /\.test\.tsx?$/u.test(file);
}

function isInsideV2(file: string): boolean {
  return v2Roots.some((root) => file.startsWith(root));
}

function isPreviewOnly(file: string): boolean {
  const area = /^features\/v2\/([^/]+)\//u.exec(file)?.[1];
  return area !== undefined && previewOnlyAreas.has(area);
}

function boundaryModuleKind(modulePath: string): "actions" | "data" | null {
  const match = boundaryModulePath.exec(modulePath);
  if (!match || previewOnlyAreas.has(match[1] ?? "")) return null;
  return match[2] === "actions" ? "actions" : "data";
}

function isSampleDataPath(resolved: string | null): boolean {
  return (
    resolved !== null &&
    (resolved === sampleDataRoot || resolved.startsWith(`${sampleDataRoot}/`))
  );
}

function stripModuleExtension(file: string): string {
  return file.replace(/\.(?:tsx?|jsx?)$/u, "").replace(/\/index$/u, "");
}

function directoryOf(file: string): string {
  const slash = file.lastIndexOf("/");
  return slash === -1 ? "" : file.slice(0, slash);
}

function normalize(file: string): string {
  const parts: string[] = [];
  for (const segment of file.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && parts.length > 0 && parts.at(-1) !== "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

/** The source-relative path a specifier names, or null for a package. */
function resolveSpecifier(from: string, specifier: string): string | null {
  if (specifier.startsWith(".")) {
    return normalize(`${directoryOf(from)}/${specifier}`);
  }
  if (specifier.startsWith("@/")) return normalize(specifier.slice(2));
  return null;
}

function classify(file: string, known: ReadonlySet<string>): FileKind {
  if (/^app\/v2\/(?:.+\/)?page\.tsx$/u.test(file)) return "page";
  if (isTestPath(file)) {
    const subject = file.replace(/-(actions|data)\.test\.(tsx?)$/u, "-$1.$2");
    const subjectCandidates = [
      subject,
      subject.replace(/\.tsx$/u, ".ts"),
    ].filter((candidate) => candidate !== file);
    const isBoundaryTest =
      subject !== file &&
      subjectCandidates.some(
        (candidate) =>
          known.has(candidate) &&
          boundaryModuleKind(stripModuleExtension(candidate)) !== null,
      );
    return isBoundaryTest ? "boundary-test" : "test";
  }
  if (boundaryFileName.test(file) && !isPreviewOnly(file)) {
    if (file.endsWith(".tsx")) return "other";
    const kind = boundaryModuleKind(stripModuleExtension(file));
    if (kind !== null) return kind;
  }
  return "other";
}

function modifiersOf(node: ts.Node): readonly ts.Modifier[] {
  return ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : [];
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return modifiersOf(node).some((modifier) => modifier.kind === kind);
}

function stringLiteralText(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;
}

function isServerOnlyImport(statement: ts.Statement | undefined): boolean {
  return (
    statement !== undefined &&
    ts.isImportDeclaration(statement) &&
    statement.importClause === undefined &&
    stringLiteralText(statement.moduleSpecifier) === "server-only"
  );
}

function walk(node: ts.Node, visit: (child: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function collectImports(
  sourceFile: ts.SourceFile,
  issues: (code: V2BoundaryIssueCode, message: string) => void,
): ImportRecord[] {
  const records: ImportRecord[] = [];
  const add = (node: ts.Node | undefined, typeOnly: boolean) => {
    const specifier = stringLiteralText(node);
    if (specifier === null) {
      issues("computed-import", "an import names a module by a computed value");
    } else {
      records.push({ specifier, typeOnly });
    }
  };

  walk(sourceFile, (node) => {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.isTypeOnly === true);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier, node.isTypeOnly);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node)) {
      add(
        ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined,
        true,
      );
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === "require";
      const isMock =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        mockCallNames.has(callee.name.text);
      if (isDynamicImport || isRequire || isMock) add(node.arguments[0], false);
    }
  });

  return records;
}

function isGuardCall(expression: ts.Expression): boolean {
  if (!ts.isAwaitExpression(expression)) return false;
  const call = expression.expression;
  return (
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    call.expression.text === guardName &&
    call.arguments.length === 0
  );
}

function isGuardStatement(statement: ts.Statement): boolean {
  if (ts.isExpressionStatement(statement)) {
    return isGuardCall(statement.expression);
  }
  if (ts.isVariableStatement(statement)) {
    const [only, ...rest] = statement.declarationList.declarations;
    return (
      only !== undefined &&
      rest.length === 0 &&
      only.initializer !== undefined &&
      isGuardCall(only.initializer)
    );
  }
  return false;
}

/**
 * True when the function re-checks the active Member as a top-level statement
 * of its own body (never inside `try`, which would swallow the redirect) and
 * opens no database before doing so.
 */
function isGuarded(fn: ts.FunctionDeclaration): boolean {
  const body = fn.body;
  if (!body) return false;
  const guard = body.statements.find(isGuardStatement);
  if (!guard) return false;
  let databaseBeforeGuard = false;
  walk(body, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "createDatabase" &&
      node.getStart() < guard.getStart()
    ) {
      databaseBeforeGuard = true;
    }
  });
  return !databaseBeforeGuard;
}

function checkFile(
  file: V2BoundarySource,
  known: ReadonlySet<string>,
): V2BoundaryIssue[] {
  const issues: V2BoundaryIssue[] = [];
  const report = (code: V2BoundaryIssueCode, message: string) => {
    issues.push({ code, message, path: file.path });
  };

  if (/(?:^|\/)route\.tsx?$/u.test(file.path)) {
    report("route-handler", "a Route Handler is not allowed under /v2");
  }
  if (boundaryFileName.test(file.path) && !isPreviewOnly(file.path)) {
    if (file.path.endsWith(".tsx") && !isTestPath(file.path)) {
      report(
        "boundary-extension",
        "a -data or -actions module is a .ts file, not .tsx",
      );
    } else if (
      !isTestPath(file.path) &&
      boundaryModuleKind(stripModuleExtension(file.path)) === null
    ) {
      report(
        "boundary-placement",
        "a -data or -actions module sits directly in features/v2/<area>/",
      );
    }
  }

  const kind = classify(file.path, known);
  const sourceFile = ts.createSourceFile(
    file.path,
    file.source,
    ts.ScriptTarget.Latest,
    true,
    file.path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const isBoundaryFile = kind === "data" || kind === "actions";
  const imports = collectImports(sourceFile, report);

  const allowed = [
    ...allowedPackages,
    ...allowedAliases,
    ...(kind === "test" || kind === "boundary-test" ? allowedForTests : []),
    ...(isBoundaryFile || kind === "boundary-test"
      ? allowedForBoundaryFiles
      : []),
    ...(kind === "page" ? allowedForPages : []),
    ...(file.path === proxyGatingTestPath ? allowedForProxyGatingTest : []),
  ];
  const isLayout = file.path === "app/v2/layout.tsx";

  for (const { specifier, typeOnly } of imports) {
    const resolved = resolveSpecifier(file.path, specifier);
    if (specifier.startsWith(".")) {
      const inside = resolved !== null && isInsideV2(`${resolved}/`);
      const messages =
        (kind === "test" || kind === "boundary-test") &&
        resolved === normalize(messagesFilePath);
      if (!inside && !messages) {
        report("import-not-allowed", `imports ${specifier}`);
      }
    } else if (!allowed.some((pattern) => pattern.test(specifier))) {
      report("import-not-allowed", `imports ${specifier}`);
    }

    if (isSampleDataPath(resolved) && (isBoundaryFile || isLayout)) {
      report(
        "sample-data-import",
        `imports sample data (${specifier}); this file must not show preview data`,
      );
    }

    if (
      kind === "other" &&
      !typeOnly &&
      resolved !== null &&
      boundaryModuleKind(stripModuleExtension(resolved)) === "data"
    ) {
      report(
        "loader-value-import",
        `imports the runtime value of a loader (${specifier}); use import type`,
      );
    }
  }

  if (kind === "page") {
    const importsLoader = imports.some(({ specifier }) => {
      const resolved = resolveSpecifier(file.path, specifier);
      return (
        resolved !== null &&
        boundaryModuleKind(stripModuleExtension(resolved)) === "data"
      );
    });
    const importsSampleData = imports.some(({ specifier }) =>
      isSampleDataPath(resolveSpecifier(file.path, specifier)),
    );
    if (importsLoader && importsSampleData) {
      report(
        "sample-data-import",
        "a page that loads real data does not also import sample data",
      );
    }
  }

  const directives = new Set<string>();
  const networkUses = new Set<string>();
  walk(sourceFile, (node) => {
    if (ts.isExpressionStatement(node)) {
      const text = stringLiteralText(node.expression);
      if (text === "use server" || text === "use client") directives.add(text);
    }
    if (ts.isIdentifier(node) && networkIdentifiers.has(node.text)) {
      networkUses.add(node.text);
    }
  });

  if (kind === "other" || kind === "page") {
    for (const directive of directives) {
      if (directive === "use server") {
        report("directive", "only a -actions module may use server");
      }
    }
    for (const name of networkUses) {
      report("network-client", `uses ${name}; a component makes no request`);
    }
  }

  if (isBoundaryFile) {
    checkBoundaryFile(file, kind, sourceFile, imports, directives, report);
  }

  return issues;
}

function checkBoundaryFile(
  file: V2BoundarySource,
  kind: "actions" | "data",
  sourceFile: ts.SourceFile,
  imports: readonly ImportRecord[],
  directives: ReadonlySet<string>,
  report: (code: V2BoundaryIssueCode, message: string) => void,
): void {
  const statements = sourceFile.statements;
  const exportedFunctions: ts.FunctionDeclaration[] = [];
  const exportCode = kind === "data" ? "data-export" : "action-export";
  const exportRule =
    kind === "data"
      ? "exports only async functions and types"
      : "exports only async functions";

  if (kind === "data") {
    if (!isServerOnlyImport(statements[0])) {
      report("data-header", 'a loader starts with import "server-only"');
    }
    for (const directive of directives) {
      report("directive", `a loader has no "${directive}" directive`);
    }
  } else {
    if (
      !file.source.startsWith('"use server";') ||
      !isServerOnlyImport(statements[1])
    ) {
      report(
        "action-header",
        'an action module starts with "use server"; then import "server-only"',
      );
    }
    if (directives.has("use client")) {
      report("directive", 'an action module has no "use client" directive');
    }
    if (
      !imports.some(
        ({ specifier, typeOnly }) => specifier === "zod" && !typeOnly,
      )
    ) {
      report("action-zod", "an action validates its input with zod");
    }
  }

  for (const statement of statements) {
    if (ts.isExportAssignment(statement)) {
      report(exportCode, `${exportRule}; found an export assignment`);
    } else if (ts.isExportDeclaration(statement)) {
      if (kind === "actions" || !statement.isTypeOnly) {
        report(exportCode, `${exportRule}; found an export list`);
      }
    } else if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      if (ts.isFunctionDeclaration(statement)) {
        const isAsync = hasModifier(statement, ts.SyntaxKind.AsyncKeyword);
        const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
        if (!isAsync || isDefault || statement.name === undefined) {
          report(exportCode, `${exportRule}; found another function export`);
        } else {
          exportedFunctions.push(statement);
        }
      } else if (
        kind === "data" &&
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement))
      ) {
        continue;
      } else {
        report(exportCode, `${exportRule}; found another export`);
      }
    }
  }

  const importsGuard = statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      stringLiteralText(statement.moduleSpecifier) ===
        "@/lib/auth/require-member" &&
      statement.importClause?.isTypeOnly !== true &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) =>
          !element.isTypeOnly &&
          element.name.text === guardName &&
          (element.propertyName === undefined ||
            element.propertyName.text === guardName),
      ),
  );
  if ((kind === "actions" || exportedFunctions.length > 0) && !importsGuard) {
    report(
      "boundary-guard-import",
      `imports ${guardName} from @/lib/auth/require-member`,
    );
  }

  for (const fn of exportedFunctions) {
    if (!isGuarded(fn)) {
      report(
        "unguarded-export",
        `${fn.name?.text ?? "an export"} must await ${guardName}() at the top level of its body, outside try and before createDatabase`,
      );
    }
  }
}

/**
 * Checks the /v2 backend boundary: only `<area>/<name>-data.ts` and
 * `<area>/<name>-actions.ts` may reach the backend, and every other /v2 file
 * keeps the preview rules. Paths are relative to `apps/web/src`; files outside
 * `app/v2` and `features/v2` are ignored.
 */
export function checkV2Boundary(
  files: readonly V2BoundarySource[],
): V2BoundaryIssue[] {
  const v2Files = files.filter((file) => isInsideV2(file.path));
  const known = new Set(v2Files.map((file) => file.path));
  return v2Files.flatMap((file) => checkFile(file, known));
}
