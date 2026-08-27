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

type StaticValue = string | readonly string[];
interface StaticBinding {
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
          bindings.push({ initializer: node.initializer, name, scope });
        } else {
          bindings.push({ name, scope });
        }
      }
    } else if (ts.isParameter(node)) {
      const scope = enclosingScope(node, true);
      for (const name of bindingNames(node.name)) {
        bindings.push({ name, scope });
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

export function sourceContainsForbiddenPrismaCommand(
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
  let forbidden = false;

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const name = importedCommandName(node.expression, commandImports);
      if (name !== undefined && shellCommandFunctions.has(name)) {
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
      const command = commandFromDenoOptions(node, bindings);
      if (command !== undefined && containsForbiddenPrismaCommand(command)) {
        forbidden = true;
      }
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const tagName = importedCommandName(node.tag, commandImports);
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
  return forbidden;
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
