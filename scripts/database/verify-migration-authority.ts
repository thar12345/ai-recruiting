import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import ts from "typescript";

import { repositoryRoot } from "./supabase-cli.js";

const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".turbo",
  ".vercel",
  "coverage",
  "node_modules",
  "playwright-report",
  "test-results",
]);
const deploymentConfigurationNames = new Set([
  "GNUmakefile",
  "Justfile",
  "Makefile",
  "Taskfile.yaml",
  "Taskfile.yml",
  "compose.yaml",
  "compose.yml",
  "docker-compose.yaml",
  "docker-compose.yml",
  "fly.toml",
  "netlify.toml",
  "Procfile",
  "render.yaml",
  "render.yml",
  "vercel.json",
]);
const forbiddenPrismaCommand =
  /(?:^|[/\\]|\b)prisma(?:@[0-9A-Za-z._+-]+)?(?:[/\\]build[/\\]index[.]js)?\s+(?:migrate\b|db\s+(?:execute|pull|push|seed)\b)/iu;
const argvCommandFunctions = new Set([
  "execFile",
  "execFileSync",
  "execa",
  "execaSync",
  "spawn",
  "spawnSync",
]);
const shellCommandFunctions = new Set([
  "exec",
  "execSync",
  "execaCommand",
  "execaCommandSync",
]);
const commandModuleNames = new Set([
  "child_process",
  "execa",
  "node:child_process",
]);
const sourceExtensions = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);
const reviewedFixtureSources = new Set([
  "scripts/database/verify-migration-authority.test.ts",
]);
const localPrismaIntrospectionSource =
  "scripts/database/local-prisma-introspection.ts" as const;
const reviewedLocalPrismaIntrospectionDigest =
  "1cf3d9c3be72c29a4e60c654624fb10685313ccb45f6d82328f203bb4c02e0fe" as const;
const reviewedPullConfig =
  'export default { datasource: { url: process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL }, schema: "./schema.prisma" };\n' as const;

type StaticValue = string | readonly string[];
interface StaticBinding {
  readonly declaration: ts.DeclarationName;
  readonly initializer?: ts.Expression;
  readonly name: string;
  readonly scope: ts.Node;
}

interface CommandImports {
  readonly aliases: ReadonlyMap<string, string>;
  readonly namespaces: ReadonlySet<string>;
}
export class MigrationAuthorityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationAuthorityError";
  }
}

export function containsForbiddenPrismaCommand(contents: string): boolean {
  return forbiddenPrismaCommand.test(
    stripHashComments(contents)
      .replace(/\\\r?\n/gu, " ")
      .replace(/(^|\n)\s*-\s+/gu, "$1 ")
      .replace(/["'`\[\]{},():;|&=]/gu, " ")
      .replace(/\s+/gu, " "),
  );
}

function matchesReviewedLocalPrismaIntrospection(source: string): boolean {
  const normalized = source.replace(/\r\n?/gu, "\n");
  return (
    createHash("sha256").update(normalized, "utf8").digest("hex") ===
    reviewedLocalPrismaIntrospectionDigest
  );
}

function stripHashComments(contents: string): string {
  let escaped = false;
  let quote: "'" | '"' | undefined;
  let result = "";

  for (let index = 0; index < contents.length; index += 1) {
    const character = contents[index];

    if (escaped) {
      result += character;
      escaped = false;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      result += character;
      escaped = true;
      continue;
    }
    if (quote !== undefined) {
      result += character;
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === "'" || character === '"') {
      result += character;
      quote = character;
      continue;
    }
    if (character === "#") {
      while (index < contents.length && contents[index] !== "\n") index += 1;
      result += "\n";
      continue;
    }
    result += character;
  }

  return result;
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  if (
    ts.isAsExpression(expression) ||
    ts.isParenthesizedExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isTypeAssertionExpression(expression)
  ) {
    return unwrapExpression(expression.expression);
  }
  return expression;
}

function callName(expression: ts.Expression): string | undefined {
  const unwrapped = unwrapExpression(expression);
  if (ts.isIdentifier(unwrapped)) return unwrapped.text;
  if (ts.isPropertyAccessExpression(unwrapped)) return unwrapped.name.text;
  return undefined;
}

function bindingNames(name: ts.BindingName): readonly string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isBindingElement(element) ? bindingNames(element.name) : [],
  );
}

function isLexicalScope(node: ts.Node): boolean {
  return (
    ts.isBlock(node) ||
    ts.isCaseBlock(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForStatement(node) ||
    ts.isSourceFile(node)
  );
}

function enclosingScope(node: ts.Node, functionScoped: boolean): ts.Node {
  let current = node.parent;
  while (current !== undefined) {
    if (
      ts.isSourceFile(current) ||
      (functionScoped && ts.isFunctionLike(current)) ||
      (!functionScoped && isLexicalScope(current))
    ) {
      return current;
    }
    current = current.parent;
  }
  return node.getSourceFile();
}

function collectStaticBindings(
  sourceFile: ts.SourceFile,
): readonly StaticBinding[] {
  const bindings: StaticBinding[] = [];

  function visit(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isVariableDeclarationList(node.parent)
    ) {
      const isConst = (node.parent.flags & ts.NodeFlags.Const) !== 0;
      const isBlockScoped =
        (node.parent.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) !== 0;
      for (const name of bindingNames(node.name)) {
        const scope = enclosingScope(node, !isBlockScoped);
        if (
          isConst &&
          ts.isIdentifier(node.name) &&
          node.initializer !== undefined
        ) {
          bindings.push({
            declaration: node.name,
            initializer: node.initializer,
            name,
            scope,
          });
        } else {
          bindings.push({ declaration: node.name, name, scope });
        }
      }
    } else if (ts.isParameter(node)) {
      const scope = enclosingScope(node, true);
      for (const name of bindingNames(node.name)) {
        bindings.push({ declaration: node.name, name, scope });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return bindings;
}

function resolveBinding(
  identifier: ts.Identifier,
  bindings: readonly StaticBinding[],
): StaticBinding | undefined {
  const position = identifier.getStart();
  return bindings
    .filter(
      ({ name, scope }) =>
        name === identifier.text &&
        scope.getStart() <= position &&
        scope.getEnd() >= identifier.getEnd(),
    )
    .sort((left, right) => {
      const leftSpan = left.scope.getEnd() - left.scope.getStart();
      const rightSpan = right.scope.getEnd() - right.scope.getStart();
      return leftSpan - rightSpan;
    })[0];
}

function collectCommandImports(sourceFile: ts.SourceFile): CommandImports {
  const aliases = new Map<string, string>();
  const namespaces = new Set<string>();

  function recordModuleBinding(name: ts.BindingName, moduleName: string): void {
    if (ts.isIdentifier(name)) {
      if (moduleName === "execa") aliases.set(name.text, "execa");
      namespaces.add(name.text);
      return;
    }
    for (const element of name.elements) {
      if (
        !ts.isBindingElement(element) ||
        element.dotDotDotToken !== undefined ||
        !ts.isIdentifier(element.name)
      ) {
        continue;
      }
      const importedName =
        element.propertyName !== undefined &&
        (ts.isIdentifier(element.propertyName) ||
          ts.isStringLiteral(element.propertyName))
          ? element.propertyName.text
          : element.name.text;
      aliases.set(element.name.text, importedName);
    }
  }

  function requiredModule(expression: ts.Expression): string | undefined {
    if (
      !ts.isCallExpression(expression) ||
      !ts.isIdentifier(expression.expression) ||
      expression.expression.text !== "require"
    ) {
      return undefined;
    }
    const moduleName = expression.arguments[0];
    return moduleName !== undefined && ts.isStringLiteral(moduleName)
      ? moduleName.text
      : undefined;
  }

  function visit(node: ts.Node): void {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      ["child_process", "execa", "node:child_process"].includes(
        node.moduleSpecifier.text,
      )
    ) {
      const clause = node.importClause;
      if (clause?.name !== undefined) {
        recordModuleBinding(clause.name, node.moduleSpecifier.text);
      }
      if (
        clause?.namedBindings !== undefined &&
        ts.isNamedImports(clause.namedBindings)
      ) {
        for (const element of clause.namedBindings.elements) {
          aliases.set(
            element.name.text,
            element.propertyName?.text ?? element.name.text,
          );
        }
      } else if (
        clause?.namedBindings !== undefined &&
        ts.isNamespaceImport(clause.namedBindings)
      ) {
        namespaces.add(clause.namedBindings.name.text);
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined
    ) {
      const moduleName = requiredModule(node.initializer);
      if (
        moduleName !== undefined &&
        ["child_process", "execa", "node:child_process"].includes(moduleName)
      ) {
        recordModuleBinding(node.name, moduleName);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return { aliases, namespaces };
}

function importedCommandName(
  expression: ts.Expression,
  imports: CommandImports,
): string | undefined {
  const unwrapped = unwrapExpression(expression);
  if (ts.isIdentifier(unwrapped)) return imports.aliases.get(unwrapped.text);
  if (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    imports.namespaces.has(unwrapped.expression.text)
  ) {
    return unwrapped.name.text;
  }
  if (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.expression.text === "Bun" &&
    (unwrapped.name.text === "spawn" || unwrapped.name.text === "spawnSync")
  ) {
    return "spawn";
  }
  return undefined;
}

function staticValue(
  expression: ts.Expression,
  bindings: readonly StaticBinding[],
  resolving = new Set<StaticBinding>(),
): StaticValue | undefined {
  const unwrapped = unwrapExpression(expression);
  if (
    ts.isStringLiteral(unwrapped) ||
    ts.isNoSubstitutionTemplateLiteral(unwrapped)
  ) {
    return unwrapped.text;
  }
  if (ts.isIdentifier(unwrapped)) {
    const binding = resolveBinding(unwrapped, bindings);
    if (binding?.initializer === undefined || resolving.has(binding)) {
      return undefined;
    }
    const nextResolving = new Set(resolving).add(binding);
    return staticValue(binding.initializer, bindings, nextResolving);
  }
  if (
    ts.isBinaryExpression(unwrapped) &&
    unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = staticValue(unwrapped.left, bindings, resolving);
    const right = staticValue(unwrapped.right, bindings, resolving);
    return typeof left === "string" && typeof right === "string"
      ? left + right
      : undefined;
  }
  if (ts.isTemplateExpression(unwrapped)) {
    let value = unwrapped.head.text;
    for (const span of unwrapped.templateSpans) {
      const expressionValue = staticValue(span.expression, bindings, resolving);
      if (typeof expressionValue !== "string") return undefined;
      value += expressionValue + span.literal.text;
    }
    return value;
  }
  if (ts.isArrayLiteralExpression(unwrapped)) {
    const values: string[] = [];
    for (const element of unwrapped.elements) {
      if (ts.isSpreadElement(element)) {
        const spread = staticValue(element.expression, bindings, resolving);
        if (!Array.isArray(spread)) return undefined;
        values.push(...spread);
        continue;
      }
      const value = staticValue(element, bindings, resolving);
      if (typeof value !== "string") return undefined;
      values.push(value);
    }
    return values;
  }
  if (ts.isCallExpression(unwrapped)) {
    const name = callName(unwrapped.expression);
    if (name === "join") {
      if (ts.isPropertyAccessExpression(unwrapped.expression)) {
        const target = staticValue(
          unwrapped.expression.expression,
          bindings,
          resolving,
        );
        if (Array.isArray(target)) {
          const separatorExpression = unwrapped.arguments[0];
          const separator =
            separatorExpression === undefined
              ? ","
              : staticValue(separatorExpression, bindings, resolving);
          return typeof separator === "string"
            ? target.join(separator)
            : undefined;
        }
      }
      const values = unwrapped.arguments.map((argument) =>
        staticValue(argument, bindings, resolving),
      );
      if (values.every((value): value is string => typeof value === "string")) {
        return values.join("/");
      }
    }
    if (
      name === "slice" &&
      ts.isPropertyAccessExpression(unwrapped.expression)
    ) {
      const target = staticValue(
        unwrapped.expression.expression,
        bindings,
        resolving,
      );
      const start = unwrapped.arguments[0];
      if (
        Array.isArray(target) &&
        start !== undefined &&
        ts.isNumericLiteral(unwrapExpression(start))
      ) {
        return target.slice(Number(unwrapExpression(start).getText()));
      }
    }
  }
  if (ts.isElementAccessExpression(unwrapped)) {
    const target = staticValue(unwrapped.expression, bindings, resolving);
    const argument = unwrapped.argumentExpression;
    if (
      Array.isArray(target) &&
      argument !== undefined &&
      ts.isNumericLiteral(unwrapExpression(argument))
    ) {
      return target[Number(unwrapExpression(argument).getText())];
    }
  }
  return undefined;
}

function commandFromArguments(
  arguments_: ts.NodeArray<ts.Expression>,
  bindings: readonly StaticBinding[],
): string | undefined {
  const executableExpression = arguments_[0];
  if (executableExpression === undefined) return undefined;
  const executable = staticValue(executableExpression, bindings);
  if (Array.isArray(executable)) return executable.join(" ");
  const argumentExpression = arguments_[1];
  if (argumentExpression === undefined) {
    return typeof executable === "string" ? executable : undefined;
  }
  const argumentsValue = staticValue(argumentExpression, bindings);
  if (Array.isArray(argumentsValue)) {
    return typeof executable === "string"
      ? [executable, ...argumentsValue].join(" ")
      : argumentsValue.join(" ");
  }
  return typeof executable === "string" ? executable : undefined;
}

function commandFromDenoOptions(
  node: ts.NewExpression,
  bindings: readonly StaticBinding[],
): string | undefined {
  const executableExpression = node.arguments?.[0];
  if (executableExpression === undefined) return undefined;
  const executable = staticValue(executableExpression, bindings);
  if (typeof executable !== "string") return undefined;

  const options = node.arguments?.[1];
  if (options === undefined || !ts.isObjectLiteralExpression(options)) {
    return executable;
  }
  const argsProperty = options.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      ((ts.isIdentifier(property.name) && property.name.text === "args") ||
        (ts.isStringLiteral(property.name) && property.name.text === "args")),
  );
  if (argsProperty === undefined) return executable;
  const argumentsValue = staticValue(argsProperty.initializer, bindings);
  return Array.isArray(argumentsValue)
    ? [executable, ...argumentsValue].join(" ")
    : executable;
}

function identifierMatches(
  expression: ts.Expression,
  expected: string,
): boolean {
  const unwrapped = unwrapExpression(expression);
  return ts.isIdentifier(unwrapped) && unwrapped.text === expected;
}

function stringMatches(expression: ts.Expression, expected: string): boolean {
  const unwrapped = unwrapExpression(expression);
  return ts.isStringLiteral(unwrapped) && unwrapped.text === expected;
}

function isProcessExecPath(expression: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expression);
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.expression.text === "process" &&
    unwrapped.name.text === "execPath"
  );
}

function bindingReadsParameterProperty(
  expression: ts.Expression,
  bindings: readonly StaticBinding[],
  parameter: ts.ParameterDeclaration,
  propertyName: string,
): boolean {
  const identifier = unwrapExpression(expression);
  if (!ts.isIdentifier(identifier)) return false;
  const initializer = resolveBinding(identifier, bindings)?.initializer;
  if (initializer === undefined) return false;
  const unwrapped = unwrapExpression(initializer);
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    resolveBinding(unwrapped.expression, bindings)?.declaration ===
      parameter.name &&
    unwrapped.name.text === propertyName
  );
}

function identifierResolvesToParameter(
  expression: ts.Expression,
  bindings: readonly StaticBinding[],
  parameter: ts.ParameterDeclaration,
): boolean {
  const identifier = unwrapExpression(expression);
  return (
    ts.isIdentifier(identifier) &&
    resolveBinding(identifier, bindings)?.declaration === parameter.name
  );
}

function expressionReadsParameterProperty(
  expression: ts.Expression,
  bindings: readonly StaticBinding[],
  parameter: ts.ParameterDeclaration,
  propertyName: string,
): boolean {
  const unwrapped = unwrapExpression(expression);
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    resolveBinding(unwrapped.expression, bindings)?.declaration ===
      parameter.name &&
    unwrapped.name.text === propertyName
  );
}

function objectProperties(
  expression: ts.Expression,
  expectedNames: readonly string[],
): ReadonlyMap<string, ts.Expression> | undefined {
  const unwrapped = unwrapExpression(expression);
  if (
    !ts.isObjectLiteralExpression(unwrapped) ||
    unwrapped.properties.length !== expectedNames.length
  ) {
    return undefined;
  }
  const properties = new Map<string, ts.Expression>();
  for (const property of unwrapped.properties) {
    if (!ts.isPropertyAssignment(property)) return undefined;
    const name =
      ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
        ? property.name.text
        : undefined;
    if (
      name === undefined ||
      !expectedNames.includes(name) ||
      properties.has(name)
    ) {
      return undefined;
    }
    properties.set(name, property.initializer);
  }
  return properties;
}

function exactPullEnvironmentFunction(
  sourceFile: ts.SourceFile,
  bindings: readonly StaticBinding[],
): ts.FunctionDeclaration | undefined {
  const declarations = sourceFile.statements.filter(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === "pullEnvironment",
  );
  if (declarations.length !== 1) return undefined;
  const declaration = declarations[0]!;
  if (
    declaration.modifiers?.some(
      ({ kind }) => kind === ts.SyntaxKind.ExportKeyword,
    ) === true ||
    declaration.asteriskToken !== undefined ||
    declaration.parameters.length !== 2 ||
    declaration.body?.statements.length !== 1
  ) {
    return undefined;
  }
  const [databaseUrl, run] = declaration.parameters;
  if (
    databaseUrl === undefined ||
    run === undefined ||
    !ts.isIdentifier(databaseUrl.name) ||
    databaseUrl.name.text !== "databaseUrl" ||
    databaseUrl.dotDotDotToken !== undefined ||
    databaseUrl.initializer !== undefined ||
    !ts.isIdentifier(run.name) ||
    run.name.text !== "run" ||
    run.dotDotDotToken !== undefined ||
    run.initializer !== undefined
  ) {
    return undefined;
  }

  const statement = declaration.body.statements[0];
  if (
    statement === undefined ||
    !ts.isReturnStatement(statement) ||
    statement.expression === undefined
  ) {
    return undefined;
  }
  const returned = unwrapExpression(statement.expression);
  if (
    !ts.isCallExpression(returned) ||
    returned.arguments.length !== 2 ||
    !ts.isPropertyAccessExpression(unwrapExpression(returned.expression))
  ) {
    return undefined;
  }
  const assign = unwrapExpression(returned.expression);
  if (
    !ts.isPropertyAccessExpression(assign) ||
    !ts.isIdentifier(assign.expression) ||
    assign.expression.text !== "Object" ||
    resolveBinding(assign.expression, bindings) !== undefined ||
    assign.name.text !== "assign"
  ) {
    return undefined;
  }
  const target = unwrapExpression(returned.arguments[0]!);
  if (
    !ts.isCallExpression(target) ||
    target.arguments.length !== 1 ||
    unwrapExpression(target.arguments[0]!).kind !== ts.SyntaxKind.NullKeyword
  ) {
    return undefined;
  }
  const create = unwrapExpression(target.expression);
  if (
    !ts.isPropertyAccessExpression(create) ||
    !ts.isIdentifier(create.expression) ||
    create.expression.text !== "Object" ||
    resolveBinding(create.expression, bindings) !== undefined ||
    create.name.text !== "create"
  ) {
    return undefined;
  }

  const names = [
    "APPDATA",
    "CHECKPOINT_DISABLE",
    "CI",
    "HOME",
    "LOCALAPPDATA",
    "NO_COLOR",
    "PRISMA_HIDE_UPDATE_MESSAGE",
    "PROVENA_LOCAL_PRISMA_INTROSPECTION_URL",
    "TEMP",
    "TMP",
    "TMPDIR",
    "USERPROFILE",
    "XDG_CACHE_HOME",
  ] as const;
  const environment = objectProperties(returned.arguments[1]!, names);
  if (environment === undefined) return undefined;
  const value = (name: (typeof names)[number]): ts.Expression | undefined =>
    environment.get(name);
  return value("APPDATA") !== undefined &&
    expressionReadsParameterProperty(
      value("APPDATA")!,
      bindings,
      run,
      "cacheDirectory",
    ) &&
    value("CHECKPOINT_DISABLE") !== undefined &&
    stringMatches(value("CHECKPOINT_DISABLE")!, "1") &&
    value("CI") !== undefined &&
    stringMatches(value("CI")!, "1") &&
    value("HOME") !== undefined &&
    expressionReadsParameterProperty(
      value("HOME")!,
      bindings,
      run,
      "homeDirectory",
    ) &&
    value("LOCALAPPDATA") !== undefined &&
    expressionReadsParameterProperty(
      value("LOCALAPPDATA")!,
      bindings,
      run,
      "cacheDirectory",
    ) &&
    value("NO_COLOR") !== undefined &&
    stringMatches(value("NO_COLOR")!, "1") &&
    value("PRISMA_HIDE_UPDATE_MESSAGE") !== undefined &&
    stringMatches(value("PRISMA_HIDE_UPDATE_MESSAGE")!, "1") &&
    value("PROVENA_LOCAL_PRISMA_INTROSPECTION_URL") !== undefined &&
    identifierResolvesToParameter(
      value("PROVENA_LOCAL_PRISMA_INTROSPECTION_URL")!,
      bindings,
      databaseUrl,
    ) &&
    value("TEMP") !== undefined &&
    expressionReadsParameterProperty(
      value("TEMP")!,
      bindings,
      run,
      "temporaryDirectory",
    ) &&
    value("TMP") !== undefined &&
    expressionReadsParameterProperty(
      value("TMP")!,
      bindings,
      run,
      "temporaryDirectory",
    ) &&
    value("TMPDIR") !== undefined &&
    expressionReadsParameterProperty(
      value("TMPDIR")!,
      bindings,
      run,
      "temporaryDirectory",
    ) &&
    value("USERPROFILE") !== undefined &&
    expressionReadsParameterProperty(
      value("USERPROFILE")!,
      bindings,
      run,
      "homeDirectory",
    ) &&
    value("XDG_CACHE_HOME") !== undefined &&
    expressionReadsParameterProperty(
      value("XDG_CACHE_HOME")!,
      bindings,
      run,
      "cacheDirectory",
    )
    ? declaration
    : undefined;
}

function exactPullConfigBinding(
  sourceFile: ts.SourceFile,
  bindings: readonly StaticBinding[],
): StaticBinding | undefined {
  const candidates = bindings.filter(
    ({ declaration, name, scope }) =>
      name === "pullConfig" &&
      scope === sourceFile &&
      ts.isIdentifier(declaration) &&
      declaration.text === "pullConfig",
  );
  return candidates.length === 1 &&
    candidates[0]?.initializer !== undefined &&
    staticValue(candidates[0].initializer, bindings) === reviewedPullConfig
    ? candidates[0]
    : undefined;
}

function enclosingFunctionDeclaration(
  node: ts.Node,
): ts.FunctionDeclaration | undefined {
  let current = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionDeclaration(current)) return current;
    if (ts.isFunctionLike(current)) return undefined;
    current = current.parent;
  }
  return undefined;
}

interface ProtectedPullFunction {
  readonly databaseUrl: ts.ParameterDeclaration;
  readonly declaration: ts.FunctionDeclaration;
  readonly installation: ts.ParameterDeclaration;
  readonly run: ts.ParameterDeclaration;
}

function exactPrivatePullFunction(
  node: ts.CallExpression,
): ProtectedPullFunction | undefined {
  const declaration = enclosingFunctionDeclaration(node);
  if (
    declaration?.name?.text !== "runLocalPrismaPull" ||
    declaration.asteriskToken !== undefined ||
    declaration.modifiers?.some(
      ({ kind }) => kind === ts.SyntaxKind.ExportKeyword,
    ) === true ||
    declaration.parameters.length !== 3
  ) {
    return undefined;
  }
  const [databaseUrl, installation, run] = declaration.parameters;
  const expected = [
    [databaseUrl, "databaseUrl"],
    [installation, "installation"],
    [run, "run"],
  ] as const;
  if (
    expected.some(
      ([parameter, name]) =>
        parameter === undefined ||
        !ts.isIdentifier(parameter.name) ||
        parameter.name.text !== name ||
        parameter.dotDotDotToken !== undefined ||
        parameter.initializer !== undefined,
    )
  ) {
    return undefined;
  }
  return {
    databaseUrl: databaseUrl!,
    declaration,
    installation: installation!,
    run: run!,
  };
}

function exactProtectedPullOptions(
  expression: ts.Expression,
  bindings: readonly StaticBinding[],
  pullFunction: ProtectedPullFunction,
): boolean {
  const unwrapped = unwrapExpression(expression);
  if (!ts.isObjectLiteralExpression(unwrapped)) return false;
  const expectedNames = [
    "cwd",
    "encoding",
    "env",
    "killSignal",
    "maxBuffer",
    "shell",
    "stdio",
    "timeout",
    "windowsHide",
  ] as const;
  if (unwrapped.properties.length !== expectedNames.length) return false;

  const properties = new Map<string, ts.Expression>();
  for (const property of unwrapped.properties) {
    if (!ts.isPropertyAssignment(property)) return false;
    const name =
      ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
        ? property.name.text
        : undefined;
    if (
      name === undefined ||
      !expectedNames.includes(name as (typeof expectedNames)[number]) ||
      properties.has(name)
    ) {
      return false;
    }
    properties.set(name, property.initializer);
  }

  const cwd = properties.get("cwd");
  const encoding = properties.get("encoding");
  const environment = properties.get("env");
  const killSignal = properties.get("killSignal");
  const maxBuffer = properties.get("maxBuffer");
  const shell = properties.get("shell");
  const stdio = properties.get("stdio");
  const timeout = properties.get("timeout");
  const windowsHide = properties.get("windowsHide");
  if (
    cwd === undefined ||
    encoding === undefined ||
    environment === undefined ||
    killSignal === undefined ||
    maxBuffer === undefined ||
    shell === undefined ||
    stdio === undefined ||
    timeout === undefined ||
    windowsHide === undefined
  ) {
    return false;
  }

  const environmentCall = unwrapExpression(environment);
  const maximumExpression = unwrapExpression(maxBuffer);
  const maximumRight = ts.isBinaryExpression(maximumExpression)
    ? unwrapExpression(maximumExpression.right)
    : undefined;
  const stdioArray = unwrapExpression(stdio);
  const environmentCallee = ts.isCallExpression(environmentCall)
    ? unwrapExpression(environmentCall.expression)
    : undefined;
  const environmentFunction = exactPullEnvironmentFunction(
    pullFunction.declaration.getSourceFile(),
    bindings,
  );
  return (
    identifierMatches(cwd, "temporaryDirectory") &&
    bindingReadsParameterProperty(
      cwd,
      bindings,
      pullFunction.run,
      "directory",
    ) &&
    stringMatches(encoding, "buffer") &&
    ts.isCallExpression(environmentCall) &&
    environmentCallee !== undefined &&
    ts.isIdentifier(environmentCallee) &&
    environmentCallee.text === "pullEnvironment" &&
    resolveBinding(environmentCallee, bindings) === undefined &&
    environmentFunction !== undefined &&
    environmentCall.arguments.length === 2 &&
    identifierResolvesToParameter(
      environmentCall.arguments[0]!,
      bindings,
      pullFunction.databaseUrl,
    ) &&
    identifierResolvesToParameter(
      environmentCall.arguments[1]!,
      bindings,
      pullFunction.run,
    ) &&
    stringMatches(killSignal, "SIGKILL") &&
    ts.isBinaryExpression(maximumExpression) &&
    maximumExpression.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    identifierMatches(maximumExpression.left, "maximumSchemaBytes") &&
    maximumRight !== undefined &&
    ts.isNumericLiteral(maximumRight) &&
    maximumRight.text === "1" &&
    unwrapExpression(shell).kind === ts.SyntaxKind.FalseKeyword &&
    ts.isArrayLiteralExpression(stdioArray) &&
    stdioArray.elements.length === 3 &&
    stringMatches(stdioArray.elements[0]!, "ignore") &&
    stringMatches(stdioArray.elements[1]!, "pipe") &&
    stringMatches(stdioArray.elements[2]!, "pipe") &&
    identifierMatches(timeout, "pullTimeoutMilliseconds") &&
    unwrapExpression(windowsHide).kind === ts.SyntaxKind.TrueKeyword
  );
}

function isProtectedLocalPrismaPull(
  node: ts.CallExpression,
  importedName: string | undefined,
  bindings: readonly StaticBinding[],
): boolean {
  const callee = unwrapExpression(node.expression);
  const pullFunction = exactPrivatePullFunction(node);
  if (
    importedName !== "spawnSync" ||
    !ts.isIdentifier(callee) ||
    callee.text !== "spawnSync" ||
    node.arguments.length !== 3 ||
    pullFunction === undefined ||
    exactPullConfigBinding(node.getSourceFile(), bindings) === undefined
  ) {
    return false;
  }
  const [executable, suppliedArguments, options] = node.arguments;
  if (
    executable === undefined ||
    suppliedArguments === undefined ||
    options === undefined ||
    !isProcessExecPath(executable)
  ) {
    return false;
  }

  const arguments_ = unwrapExpression(suppliedArguments);
  if (
    !ts.isArrayLiteralExpression(arguments_) ||
    arguments_.elements.length !== 10
  ) {
    return false;
  }
  const elements = arguments_.elements;
  return (
    elements.every((element) => !ts.isSpreadElement(element)) &&
    identifierMatches(elements[0]!, "prismaCliEntrypoint") &&
    bindingReadsParameterProperty(
      elements[0]!,
      bindings,
      pullFunction.installation,
      "cliEntrypoint",
    ) &&
    stringMatches(elements[1]!, "db") &&
    stringMatches(elements[2]!, "pull") &&
    stringMatches(elements[3]!, "--print") &&
    stringMatches(elements[4]!, "--config") &&
    identifierMatches(elements[5]!, "configPath") &&
    bindingReadsParameterProperty(
      elements[5]!,
      bindings,
      pullFunction.run,
      "configPath",
    ) &&
    stringMatches(elements[6]!, "--schema") &&
    identifierMatches(elements[7]!, "schemaPath") &&
    bindingReadsParameterProperty(
      elements[7]!,
      bindings,
      pullFunction.run,
      "schemaPath",
    ) &&
    stringMatches(elements[8]!, "--schemas") &&
    stringMatches(elements[9]!, "app,auth") &&
    exactProtectedPullOptions(options, bindings, pullFunction)
  );
}

function exactProtectedSpawnImport(
  node: ts.ImportDeclaration,
): ts.ImportSpecifier | undefined {
  if (
    !ts.isStringLiteral(node.moduleSpecifier) ||
    node.moduleSpecifier.text !== "node:child_process"
  ) {
    return undefined;
  }
  const clause = node.importClause;
  if (
    clause === undefined ||
    clause.isTypeOnly ||
    clause.name !== undefined ||
    clause.namedBindings === undefined ||
    !ts.isNamedImports(clause.namedBindings) ||
    clause.namedBindings.elements.length !== 1
  ) {
    return undefined;
  }
  const specifier = clause.namedBindings.elements[0];
  return specifier !== undefined &&
    !specifier.isTypeOnly &&
    specifier.propertyName === undefined &&
    specifier.name.text === "spawnSync"
    ? specifier
    : undefined;
}

function protectedPullEnvironmentCallee(
  approvedCall: ts.CallExpression,
): ts.Identifier | undefined {
  const options = approvedCall.arguments[2];
  if (options === undefined) return undefined;
  const unwrapped = unwrapExpression(options);
  if (!ts.isObjectLiteralExpression(unwrapped)) return undefined;
  const environment = unwrapped.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      ((ts.isIdentifier(property.name) && property.name.text === "env") ||
        (ts.isStringLiteral(property.name) && property.name.text === "env")),
  )?.initializer;
  if (environment === undefined) return undefined;
  const call = unwrapExpression(environment);
  if (!ts.isCallExpression(call)) return undefined;
  const callee = unwrapExpression(call.expression);
  return ts.isIdentifier(callee) && callee.text === "pullEnvironment"
    ? callee
    : undefined;
}

function exactPublicPullInvocation(
  node: ts.CallExpression,
  sourceFile: ts.SourceFile,
  bindings: readonly StaticBinding[],
): boolean {
  let publicDeclaration: ts.FunctionDeclaration | undefined;
  let current = node.parent;
  while (current !== undefined) {
    if (
      ts.isFunctionDeclaration(current) &&
      current.name?.text === "introspectLocalPrismaProjection"
    ) {
      publicDeclaration = current;
      break;
    }
    current = current.parent;
  }
  if (
    publicDeclaration === undefined ||
    publicDeclaration.parent !== sourceFile ||
    publicDeclaration.modifiers?.some(
      ({ kind }) => kind === ts.SyntaxKind.ExportKeyword,
    ) !== true ||
    publicDeclaration.parameters.length !== 1 ||
    node.arguments.length !== 3
  ) {
    return false;
  }
  const databaseUrl = publicDeclaration.parameters[0];
  if (
    databaseUrl === undefined ||
    !ts.isIdentifier(databaseUrl.name) ||
    databaseUrl.name.text !== "databaseUrl" ||
    databaseUrl.dotDotDotToken !== undefined ||
    databaseUrl.initializer !== undefined ||
    !identifierResolvesToParameter(node.arguments[0]!, bindings, databaseUrl)
  ) {
    return false;
  }

  const installationIdentifier = unwrapExpression(node.arguments[1]!);
  if (!ts.isIdentifier(installationIdentifier)) return false;
  const installationInitializer = resolveBinding(
    installationIdentifier,
    bindings,
  )?.initializer;
  if (installationInitializer === undefined) return false;
  const installationCall = unwrapExpression(installationInitializer);
  if (
    !ts.isCallExpression(installationCall) ||
    installationCall.arguments.length !== 0
  ) {
    return false;
  }
  const resolver = unwrapExpression(installationCall.expression);
  if (
    !ts.isIdentifier(resolver) ||
    resolver.text !== "resolvePinnedPrismaIntrospectionInstallation" ||
    resolveBinding(resolver, bindings) !== undefined
  ) {
    return false;
  }
  const resolverDeclarations = sourceFile.statements.filter(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === "resolvePinnedPrismaIntrospectionInstallation",
  );
  if (resolverDeclarations.length !== 1) return false;

  const runIdentifier = unwrapExpression(node.arguments[2]!);
  if (!ts.isIdentifier(runIdentifier)) return false;
  const runDeclaration = resolveBinding(runIdentifier, bindings)?.declaration;
  return (
    runDeclaration !== undefined &&
    ts.isIdentifier(runDeclaration) &&
    runDeclaration.text === "run" &&
    ts.isParameter(runDeclaration.parent) &&
    runDeclaration.parent.dotDotDotToken === undefined &&
    runDeclaration.parent.initializer === undefined &&
    isInsideNode(runDeclaration.parent, publicDeclaration)
  );
}

function isInsideNode(node: ts.Node, ancestor: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

type WorkspaceConfigCall =
  | "create:check"
  | "create:pull-1"
  | "create:pull-2"
  | "verify:check"
  | "verify:pull-1"
  | "verify:pull-2";

function exactTopLevelFunction(
  sourceFile: ts.SourceFile,
  name: string,
  exported: boolean,
): ts.FunctionDeclaration | undefined {
  const declarations: ts.FunctionDeclaration[] = [];
  function visit(node: ts.Node): void {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
      declarations.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  if (declarations.length !== 1) return undefined;
  const declaration = declarations[0]!;
  const isExported =
    declaration.modifiers?.some(
      ({ kind }) => kind === ts.SyntaxKind.ExportKeyword,
    ) === true;
  return declaration.parent === sourceFile && isExported === exported
    ? declaration
    : undefined;
}

function protectedWorkspaceConfigUsageIsExact(
  sourceFile: ts.SourceFile,
  bindings: readonly StaticBinding[],
): boolean {
  const pullConfigBinding = exactPullConfigBinding(sourceFile, bindings);
  const workspaceFactory = exactTopLevelFunction(
    sourceFile,
    "createLocalPrismaIntrospectionWorkspace",
    true,
  );
  const createRunDeclaration = exactTopLevelFunction(
    sourceFile,
    "createRun",
    false,
  );
  const workspaceRunIsSafeDeclaration = exactTopLevelFunction(
    sourceFile,
    "workspaceRunIsSafe",
    false,
  );
  if (
    pullConfigBinding === undefined ||
    workspaceFactory?.name === undefined ||
    createRunDeclaration?.name === undefined ||
    workspaceRunIsSafeDeclaration?.name === undefined
  ) {
    return false;
  }
  const exactPullConfig = pullConfigBinding;
  const exactWorkspaceFactory = workspaceFactory;
  const createRunDeclarationName = createRunDeclaration.name;
  const workspaceRunIsSafeDeclarationName = workspaceRunIsSafeDeclaration.name;

  const calls = new Map<WorkspaceConfigCall, number>();
  let invalid = false;

  function recordHelperCall(
    identifier: ts.Identifier,
    helper: "create" | "verify",
  ): void {
    if (
      !ts.isCallExpression(identifier.parent) ||
      unwrapExpression(identifier.parent.expression) !== identifier ||
      !isInsideNode(identifier.parent, exactWorkspaceFactory)
    ) {
      invalid = true;
      return;
    }
    const call = identifier.parent;
    const expectedArgumentCount = helper === "create" ? 4 : 6;
    const configIndex = helper === "create" ? 2 : 3;
    if (call.arguments.length !== expectedArgumentCount) {
      invalid = true;
      return;
    }
    const label = call.arguments[1];
    const config = call.arguments[configIndex];
    if (
      label === undefined ||
      config === undefined ||
      !ts.isStringLiteral(unwrapExpression(label))
    ) {
      invalid = true;
      return;
    }
    const labelText = (unwrapExpression(label) as ts.StringLiteral).text;
    if (!new Set(["check", "pull-1", "pull-2"]).has(labelText)) {
      invalid = true;
      return;
    }
    const configIdentifier = unwrapExpression(config);
    const expectedConfigName =
      labelText === "check" ? "checkConfig" : "pullConfig";
    if (
      !ts.isIdentifier(configIdentifier) ||
      configIdentifier.text !== expectedConfigName ||
      (labelText !== "check" &&
        resolveBinding(configIdentifier, bindings) !== exactPullConfig)
    ) {
      invalid = true;
      return;
    }
    const key = `${helper}:${labelText}` as WorkspaceConfigCall;
    calls.set(key, (calls.get(key) ?? 0) + 1);
  }

  function verifyReferences(node: ts.Node): void {
    if (ts.isIdentifier(node) && node.text === "pullConfig") {
      if (node === exactPullConfig.declaration) {
        // The declaration and the four exact workspace call arguments are the
        // only references allowed.
      } else {
        const call = ts.isCallExpression(node.parent) ? node.parent : undefined;
        const callee =
          call === undefined ? undefined : unwrapExpression(call.expression);
        const configArgument =
          call === undefined || callee === undefined || !ts.isIdentifier(callee)
            ? undefined
            : callee.text === "createRun"
              ? call.arguments[2]
              : callee.text === "workspaceRunIsSafe"
                ? call.arguments[3]
                : undefined;
        const isExactConfigArgument =
          call !== undefined &&
          configArgument !== undefined &&
          unwrapExpression(configArgument) === node;
        if (
          resolveBinding(node, bindings) !== exactPullConfig ||
          !isExactConfigArgument ||
          call === undefined ||
          !isInsideNode(call, exactWorkspaceFactory)
        ) {
          invalid = true;
        }
      }
    }
    if (ts.isIdentifier(node) && node.text === "createRun") {
      if (node !== createRunDeclarationName) recordHelperCall(node, "create");
    }
    if (ts.isIdentifier(node) && node.text === "workspaceRunIsSafe") {
      if (node !== workspaceRunIsSafeDeclarationName) {
        recordHelperCall(node, "verify");
      }
    }
    ts.forEachChild(node, verifyReferences);
  }
  verifyReferences(sourceFile);

  const expectedCalls: readonly WorkspaceConfigCall[] = [
    "create:check",
    "create:pull-1",
    "create:pull-2",
    "verify:check",
    "verify:pull-1",
    "verify:pull-2",
  ];
  return (
    !invalid &&
    calls.size === expectedCalls.length &&
    expectedCalls.every((call) => calls.get(call) === 1)
  );
}

function protectedSourceCapabilityIsExact(
  sourceFile: ts.SourceFile,
  approvedCall: ts.CallExpression,
  bindings: readonly StaticBinding[],
): boolean {
  let importBinding: ts.Identifier | undefined;
  let importModuleSpecifier: ts.StringLiteral | undefined;
  let invalid = false;
  let privatePullInvocations = 0;

  function findImport(node: ts.Node): void {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      commandModuleNames.has(node.moduleSpecifier.text)
    ) {
      const specifier = exactProtectedSpawnImport(node);
      if (specifier === undefined || importBinding !== undefined) {
        invalid = true;
      } else {
        importBinding = specifier.name;
        importModuleSpecifier = node.moduleSpecifier;
      }
    }
    ts.forEachChild(node, findImport);
  }
  findImport(sourceFile);
  if (
    invalid ||
    importBinding === undefined ||
    !protectedWorkspaceConfigUsageIsExact(sourceFile, bindings)
  ) {
    return false;
  }

  const approvedCallee = unwrapExpression(approvedCall.expression);
  const approvedExecutable = unwrapExpression(approvedCall.arguments[0]!);
  if (
    !ts.isIdentifier(approvedCallee) ||
    !ts.isPropertyAccessExpression(approvedExecutable) ||
    !ts.isIdentifier(approvedExecutable.expression)
  ) {
    return false;
  }
  const approvedProcess = approvedExecutable.expression;
  const pullDeclaration = exactPrivatePullFunction(approvedCall)?.declaration;
  const environmentDeclaration = exactPullEnvironmentFunction(
    sourceFile,
    bindings,
  );
  const environmentCallee = protectedPullEnvironmentCallee(approvedCall);
  if (
    pullDeclaration?.name === undefined ||
    environmentDeclaration?.name === undefined ||
    environmentCallee === undefined
  ) {
    return false;
  }
  const pullDeclarationName = pullDeclaration.name;
  const environmentDeclarationName = environmentDeclaration.name;

  function verifyReferences(node: ts.Node): void {
    if (
      ts.isStringLiteral(node) &&
      commandModuleNames.has(node.text) &&
      node !== importModuleSpecifier
    ) {
      invalid = true;
    }
    if (ts.isIdentifier(node) && node.text === "spawnSync") {
      if (node !== importBinding && node !== approvedCallee) invalid = true;
    }
    if (ts.isIdentifier(node) && node.text === "process") {
      if (node !== approvedProcess) invalid = true;
    }
    if (ts.isIdentifier(node) && node.text === "runLocalPrismaPull") {
      if (node === pullDeclarationName) {
        // The private declaration is the only non-call reference allowed.
      } else if (
        ts.isCallExpression(node.parent) &&
        unwrapExpression(node.parent.expression) === node &&
        exactPublicPullInvocation(node.parent, sourceFile, bindings)
      ) {
        privatePullInvocations += 1;
      } else {
        invalid = true;
      }
    }
    if (ts.isIdentifier(node) && node.text === "pullEnvironment") {
      if (node !== environmentDeclarationName && node !== environmentCallee) {
        invalid = true;
      }
    }
    if (
      ts.isIdentifier(node) &&
      (node.text === "Bun" || node.text === "Deno" || node.text === "require")
    ) {
      invalid = true;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      invalid = true;
    }
    ts.forEachChild(node, verifyReferences);
  }
  verifyReferences(sourceFile);
  return !invalid && privatePullInvocations === 1;
}

/**
 * Exercise the static command contract independently from the reviewed-source
 * fingerprint. Repository inspection must use sourceContainsForbiddenPrismaCommand.
 */
export function sourceViolatesPrismaCommandStructure(
  source: string,
  filename = "source.ts",
): boolean {
  const sourceFile = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const bindings = collectStaticBindings(sourceFile);
  const commandImports = collectCommandImports(sourceFile);
  const isProtectedIntrospectionSource =
    filename === localPrismaIntrospectionSource;
  let protectedPullCallsites = 0;
  let approvedProtectedPull: ts.CallExpression | undefined;
  let forbidden = false;

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const name = importedCommandName(node.expression, commandImports);
      const protectedPull = isProtectedLocalPrismaPull(node, name, bindings);
      if (protectedPull) {
        if (isProtectedIntrospectionSource) {
          protectedPullCallsites += 1;
          approvedProtectedPull ??= node;
          if (protectedPullCallsites > 1) forbidden = true;
        } else {
          forbidden = true;
        }
      } else if (
        isProtectedIntrospectionSource &&
        name !== undefined &&
        (shellCommandFunctions.has(name) || argvCommandFunctions.has(name))
      ) {
        // The reviewed source owns one command capability only. Dynamic or
        // additional process calls fail closed instead of inheriting the
        // repository-wide bounded static-command analysis.
        forbidden = true;
      } else if (name !== undefined && shellCommandFunctions.has(name)) {
        const commandExpression = node.arguments[0];
        const command =
          commandExpression === undefined
            ? undefined
            : staticValue(commandExpression, bindings);
        if (
          typeof command === "string" &&
          containsForbiddenPrismaCommand(command)
        ) {
          forbidden = true;
        }
      } else if (name !== undefined && argvCommandFunctions.has(name)) {
        const command = commandFromArguments(node.arguments, bindings);
        if (command !== undefined && containsForbiddenPrismaCommand(command)) {
          forbidden = true;
        }
      }
    }
    if (
      ts.isNewExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Deno" &&
      node.expression.name.text === "Command"
    ) {
      if (isProtectedIntrospectionSource) forbidden = true;
      const command = commandFromDenoOptions(node, bindings);
      if (command !== undefined && containsForbiddenPrismaCommand(command)) {
        forbidden = true;
      }
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const tagName = importedCommandName(node.tag, commandImports);
      if (isProtectedIntrospectionSource && tagName === "$") forbidden = true;
      const command =
        tagName === "$" ? staticValue(node.template, bindings) : undefined;
      if (
        typeof command === "string" &&
        containsForbiddenPrismaCommand(command)
      ) {
        forbidden = true;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  if (isProtectedIntrospectionSource) {
    if (
      protectedPullCallsites !== 1 ||
      approvedProtectedPull === undefined ||
      !protectedSourceCapabilityIsExact(
        sourceFile,
        approvedProtectedPull,
        bindings,
      )
    ) {
      forbidden = true;
    }
  }
  return forbidden;
}

export function sourceContainsForbiddenPrismaCommand(
  source: string,
  filename = "source.ts",
): boolean {
  if (
    filename === localPrismaIntrospectionSource &&
    !matchesReviewedLocalPrismaIntrospection(source)
  ) {
    return true;
  }
  return sourceViolatesPrismaCommandStructure(source, filename);
}

function isWorkflow(relativePath: string): boolean {
  return (
    relativePath.startsWith(".github/workflows/") &&
    /[.]ya?ml$/u.test(relativePath)
  );
}

function isCompositeAction(relativePath: string): boolean {
  return (
    relativePath.startsWith(".github/actions/") &&
    /\/(?:action)[.]ya?ml$/u.test(relativePath)
  );
}

function isExecutableSurface(
  relativePath: string,
  hasExecutableMode = false,
): boolean {
  const basename = path.posix.basename(relativePath);
  return (
    basename === "package.json" ||
    basename === "Dockerfile" ||
    basename.startsWith("Dockerfile.") ||
    basename.toLowerCase() === "justfile" ||
    /^(?:docker-)?compose(?:[.-].+)?[.]ya?ml$/u.test(basename) ||
    /[.](?:bash|sh|zsh)$/u.test(basename) ||
    deploymentConfigurationNames.has(basename) ||
    hasExecutableMode ||
    isWorkflow(relativePath) ||
    isCompositeAction(relativePath)
  );
}

function isExecutableSource(relativePath: string): boolean {
  return (
    sourceExtensions.has(path.posix.extname(relativePath)) &&
    !reviewedFixtureSources.has(relativePath)
  );
}

function packageScripts(contents: string): string {
  const parsed: unknown = JSON.parse(contents);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new MigrationAuthorityError(
      "A package manifest could not be inspected for migration commands.",
    );
  }

  const scripts = (parsed as Record<string, unknown>).scripts;
  if (scripts === undefined) return "";
  if (
    typeof scripts !== "object" ||
    scripts === null ||
    Array.isArray(scripts)
  ) {
    throw new MigrationAuthorityError(
      "A package manifest has an invalid scripts section.",
    );
  }

  const commands: string[] = [];
  for (const command of Object.values(scripts)) {
    if (typeof command !== "string") {
      throw new MigrationAuthorityError(
        "A package manifest has a non-string script command.",
      );
    }
    commands.push(command);
  }
  return commands.join("\n");
}

async function inspectExecutableSurface(
  absolutePath: string,
  relativePath: string,
): Promise<void> {
  const contents = await readFile(absolutePath, "utf8");
  const forbidden = isExecutableSource(relativePath)
    ? sourceContainsForbiddenPrismaCommand(contents, relativePath)
    : containsForbiddenPrismaCommand(
        relativePath.endsWith("package.json")
          ? packageScripts(contents)
          : contents,
      );
  if (forbidden) {
    throw new MigrationAuthorityError(
      "Executable repository configuration invokes a forbidden Prisma database command.",
    );
  }
}

async function inspectDirectory(
  root: string,
  relativeDirectory = "",
): Promise<void> {
  const absoluteDirectory = path.join(root, relativeDirectory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

  for (const entry of entries) {
    if (relativeDirectory.length === 0 && ignoredDirectories.has(entry.name)) {
      continue;
    }
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;

    const relativePath = path.posix.join(relativeDirectory, entry.name);
    const absolutePath = path.join(root, relativePath);
    const isPrismaMigrationsDirectory =
      entry.name === "migrations" &&
      path.posix.basename(relativeDirectory) === "prisma";
    const isMigrationLock = entry.name === "migration_lock.toml";

    if (isPrismaMigrationsDirectory || isMigrationLock) {
      throw new MigrationAuthorityError(
        "Prisma migration artifacts are forbidden because Supabase SQL owns DDL.",
      );
    }

    if (entry.isSymbolicLink()) {
      throw new MigrationAuthorityError(
        "Repository symbolic links are unsupported because they can hide migration execution surfaces.",
      );
    }

    if (entry.isDirectory()) {
      await inspectDirectory(root, relativePath);
      continue;
    }

    if (!entry.isFile()) continue;
    const stats = await lstat(absolutePath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new MigrationAuthorityError(
        "Executable repository configuration must be a regular file.",
      );
    }
    if (
      isExecutableSurface(relativePath, (stats.mode & 0o111) !== 0) ||
      isExecutableSource(relativePath)
    ) {
      await inspectExecutableSurface(absolutePath, relativePath);
    }
  }
}

export async function verifyMigrationAuthority(root: string): Promise<void> {
  const stats = await lstat(root);
  if (
    !path.isAbsolute(root) ||
    stats.isSymbolicLink() ||
    !stats.isDirectory()
  ) {
    throw new MigrationAuthorityError(
      "The migration-authority verifier requires a regular repository directory.",
    );
  }
  await inspectDirectory(root);
}

export async function runMigrationAuthorityVerification(
  root: string,
  stderr: (message: string) => void,
  stdout: (message: string) => void,
): Promise<number> {
  try {
    await verifyMigrationAuthority(root);
    stdout(
      "No competing Prisma migration authority was found in reviewed repository execution surfaces.",
    );
    return 0;
  } catch (error) {
    stderr(
      error instanceof MigrationAuthorityError
        ? error.message
        : "Migration authority could not be verified.",
    );
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runMigrationAuthorityVerification(
    repositoryRoot,
    (message) => console.error(message),
    (message) => console.log(message),
  ).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    () => {
      console.error("Migration authority could not be verified.");
      process.exitCode = 1;
    },
  );
}
