import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

interface SpawnResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
}

interface GeneratedFile {
  readonly digest: string;
  readonly path: string;
}

interface Dependencies {
  readonly clearOutput: () => Promise<void>;
  readonly generate: () => SpawnResult;
  readonly outputIsDisposable: () => Promise<boolean>;
  readonly snapshotOutput: () => Promise<readonly GeneratedFile[]>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export interface PrismaInvocation {
  readonly cliEntrypoint: string;
  readonly configPath: string;
  readonly packageDirectory: string;
  readonly schemaPath: string;
}

export interface PrismaOutputContract {
  readonly configRelativePath: string;
  readonly generatedRelativeDirectory: string;
  readonly repositoryRoot: string;
  readonly schemaRelativePath: string;
}

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const databasePackageRelativeDirectory = "packages/database" as const;
const databasePackageDirectory = path.join(
  repositoryRoot,
  databasePackageRelativeDirectory,
);
const generatedRelativeDirectory =
  "packages/database/src/generated/prisma" as const;
const generatedDirectory = path.join(
  repositoryRoot,
  generatedRelativeDirectory,
);
const prismaCliEntrypoint = path.join(
  databasePackageDirectory,
  "node_modules",
  "prisma",
  "build",
  "index.js",
);
const prismaConfigPath = path.join(
  databasePackageDirectory,
  "prisma.config.ts",
);
const prismaConfigRelativePath = "packages/database/prisma.config.ts" as const;
const prismaSchemaPath = path.join(
  databasePackageDirectory,
  "prisma",
  "schema.prisma",
);
const prismaSchemaRelativePath =
  "packages/database/prisma/schema.prisma" as const;

async function directoryManifest(
  directory: string,
  relativeDirectory = "",
): Promise<readonly GeneratedFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

  const manifest: GeneratedFile[] = [];
  for (const entry of entries) {
    const relativePath =
      relativeDirectory.length === 0
        ? entry.name
        : `${relativeDirectory}/${entry.name}`;
    const absolutePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      manifest.push(...(await directoryManifest(absolutePath, relativePath)));
      continue;
    }
    if (!entry.isFile()) {
      throw new Error("Generated output contains a non-file entry.");
    }

    manifest.push({
      digest: createHash("sha256")
        .update(await readFile(absolutePath))
        .digest("hex"),
      path: relativePath,
    });
  }

  return manifest;
}

function manifestsMatch(
  first: readonly GeneratedFile[],
  second: readonly GeneratedFile[],
): boolean {
  return (
    first.length === second.length &&
    first.every(
      (file, index) =>
        file.path === second[index]?.path &&
        file.digest === second[index]?.digest,
    )
  );
}

function hasClientEntryPoint(manifest: readonly GeneratedFile[]): boolean {
  return manifest.some(
    ({ path: generatedPath }) => generatedPath === "client.ts",
  );
}

function generationFailure(
  result: SpawnResult,
  dependencies: Dependencies,
): number | undefined {
  if (result.error !== undefined) {
    dependencies.stderr("The repository-pinned Prisma CLI could not start.");
    return 1;
  }
  if (result.status === null) {
    dependencies.stderr(
      result.signal === null
        ? "Prisma generation ended without an exit status."
        : "Prisma generation was interrupted.",
    );
    return 1;
  }
  if (result.status !== 0) {
    dependencies.stderr("Prisma generation failed.");
    return result.status;
  }
  return undefined;
}

export async function verifyPrismaGeneration(
  dependencies: Dependencies,
): Promise<number> {
  try {
    if (!(await dependencies.outputIsDisposable())) {
      dependencies.stderr(
        "Prisma generation stopped because its output is not safely ignored and untracked.",
      );
      return 1;
    }

    await dependencies.clearOutput();
    const firstFailure = generationFailure(
      dependencies.generate(),
      dependencies,
    );
    if (firstFailure !== undefined) return firstFailure;

    const first = await dependencies.snapshotOutput();
    if (!hasClientEntryPoint(first)) {
      dependencies.stderr(
        "Prisma did not produce the expected generated client entry point.",
      );
      return 1;
    }

    await dependencies.clearOutput();
    const secondFailure = generationFailure(
      dependencies.generate(),
      dependencies,
    );
    if (secondFailure !== undefined) return secondFailure;

    const second = await dependencies.snapshotOutput();
    if (!hasClientEntryPoint(second)) {
      dependencies.stderr(
        "Prisma did not produce the expected generated client entry point.",
      );
      return 1;
    }
    if (!manifestsMatch(first, second)) {
      dependencies.stderr(
        "Prisma generated different bytes from identical pinned inputs.",
      );
      return 1;
    }

    dependencies.stdout(
      "Prisma generation is byte-for-byte deterministic from the checked-in schema.",
    );
    return 0;
  } catch {
    dependencies.stderr(
      "Prisma generation verification could not inspect its generated output.",
    );
    return 1;
  }
}

export function runPrismaGeneration(
  invocation: PrismaInvocation,
  nodeExecutable: string,
  spawn: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptions,
  ) => SpawnResult,
): SpawnResult {
  return spawn(
    nodeExecutable,
    [
      invocation.cliEntrypoint,
      "generate",
      "--config",
      invocation.configPath,
      "--schema",
      invocation.schemaPath,
      "--generator",
      "client",
    ],
    {
      cwd: invocation.packageDirectory,
      shell: false,
      stdio: "inherit",
    },
  );
}

function validRepositoryRelativePath(relativePath: string): boolean {
  return (
    relativePath.length > 0 &&
    !path.isAbsolute(relativePath) &&
    !relativePath.includes("\\") &&
    path.posix.normalize(relativePath) === relativePath &&
    relativePath !== ".." &&
    !relativePath.startsWith("../")
  );
}

function ancestorDirectories(relativePath: string): readonly string[] {
  const segments = relativePath.split("/");
  segments.pop();

  const ancestors: string[] = [];
  for (let index = 1; index <= segments.length; index += 1) {
    ancestors.push(segments.slice(0, index).join("/"));
  }
  return ancestors;
}

async function protectedPathsAreSafe(
  contract: PrismaOutputContract,
): Promise<boolean> {
  const requiredFiles = [
    ".gitignore",
    contract.configRelativePath,
    contract.schemaRelativePath,
  ];
  const requiredDirectories = new Set(
    requiredFiles.flatMap(ancestorDirectories),
  );
  const outputComponents = [
    ...ancestorDirectories(contract.generatedRelativeDirectory),
    contract.generatedRelativeDirectory,
  ];

  for (const relativePath of [...requiredDirectories, ...outputComponents]) {
    try {
      const stats = await lstat(
        path.join(contract.repositoryRoot, relativePath),
      );
      if (stats.isSymbolicLink() || !stats.isDirectory()) return false;
    } catch (error) {
      if (
        typeof error !== "object" ||
        error === null ||
        !("code" in error) ||
        error.code !== "ENOENT"
      ) {
        throw error;
      }
      if (requiredDirectories.has(relativePath)) return false;
    }
  }

  for (const relativePath of requiredFiles) {
    try {
      const stats = await lstat(
        path.join(contract.repositoryRoot, relativePath),
      );
      if (stats.isSymbolicLink() || !stats.isFile()) return false;
    } catch {
      return false;
    }
  }

  return true;
}

function configuredClientOutput(schema: string): string | undefined {
  const clientGenerators = [
    ...schema.matchAll(/\bgenerator\s+client\s*\{(?<body>[^}]*)\}/gu),
  ];
  if (clientGenerators.length !== 1) return undefined;

  const body = clientGenerators[0]?.groups?.body;
  if (body === undefined) return undefined;

  const outputs = [
    ...body.matchAll(
      /^\s*output\s*=\s*"(?<output>[^"\r\n]+)"\s*(?:\/\/.*)?$/gmu,
    ),
  ];
  return outputs.length === 1 ? outputs[0]?.groups?.output : undefined;
}

function successfulGitCheck(
  contract: PrismaOutputContract,
  arguments_: readonly string[],
  expectedStatus: number,
): boolean {
  const result = spawnSync("git", arguments_, {
    cwd: contract.repositoryRoot,
    shell: false,
    stdio: "ignore",
  });
  return (
    result.error === undefined &&
    result.signal === null &&
    result.status === expectedStatus
  );
}

export async function outputIsSafelyDisposable(
  contract: PrismaOutputContract,
): Promise<boolean> {
  if (
    !path.isAbsolute(contract.repositoryRoot) ||
    ![
      contract.configRelativePath,
      contract.generatedRelativeDirectory,
      contract.schemaRelativePath,
    ].every(validRepositoryRelativePath) ||
    !(await protectedPathsAreSafe(contract))
  ) {
    return false;
  }

  const ignoreContents = await readFile(
    path.join(contract.repositoryRoot, ".gitignore"),
    "utf8",
  );
  const expectedIgnore = `/${contract.generatedRelativeDirectory}/`;
  if (!ignoreContents.split(/\r?\n/u).includes(expectedIgnore)) return false;

  const schema = await readFile(
    path.join(contract.repositoryRoot, contract.schemaRelativePath),
    "utf8",
  );
  const output = configuredClientOutput(schema);
  if (output === undefined) return false;

  const configuredOutput = path.resolve(
    path.dirname(
      path.join(contract.repositoryRoot, contract.schemaRelativePath),
    ),
    output,
  );
  const protectedOutput = path.resolve(
    contract.repositoryRoot,
    contract.generatedRelativeDirectory,
  );
  if (configuredOutput !== protectedOutput) return false;

  for (const inputPath of [
    ".gitignore",
    contract.configRelativePath,
    contract.schemaRelativePath,
  ]) {
    if (
      !successfulGitCheck(
        contract,
        ["check-ignore", "--quiet", "--no-index", "--", inputPath],
        1,
      )
    ) {
      return false;
    }
  }

  if (
    !successfulGitCheck(
      contract,
      [
        "check-ignore",
        "--quiet",
        "--no-index",
        "--",
        `${contract.generatedRelativeDirectory}/.generation-probe`,
      ],
      0,
    )
  ) {
    return false;
  }

  return successfulGitCheck(
    contract,
    ["ls-files", "--error-unmatch", "--", contract.generatedRelativeDirectory],
    1,
  );
}

const [invokedModule] = process.argv.slice(1);
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  const verification = verifyPrismaGeneration({
    clearOutput: async () =>
      rm(generatedDirectory, { force: true, recursive: true }),
    generate: () =>
      runPrismaGeneration(
        {
          cliEntrypoint: prismaCliEntrypoint,
          configPath: prismaConfigPath,
          packageDirectory: databasePackageDirectory,
          schemaPath: prismaSchemaPath,
        },
        process.execPath,
        (command, arguments_, options) =>
          spawnSync(command, arguments_, options),
      ),
    outputIsDisposable: async () =>
      outputIsSafelyDisposable({
        configRelativePath: prismaConfigRelativePath,
        generatedRelativeDirectory,
        repositoryRoot,
        schemaRelativePath: prismaSchemaRelativePath,
      }),
    snapshotOutput: async () => directoryManifest(generatedDirectory),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  });
  void verification.then((exitCode) => {
    process.exitCode = exitCode;
  });
}
