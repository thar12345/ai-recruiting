function packageBoundary(packageName, allowedPackages) {
  return {
    name: `${packageName}-package-boundary`,
    severity: "error",
    comment: `${packageName} may only depend on its documented Provena package layers.`,
    from: { path: `^packages/${packageName}/` },
    to: {
      path: `^packages/(?!(?:${allowedPackages.join("|")})/)`,
    },
  };
}

const publicAliasDependencyTypes = [
  "aliased",
  "aliased-subpath-import",
  "aliased-tsconfig",
  "aliased-tsconfig-base-url",
  "aliased-tsconfig-paths",
  "aliased-workspace",
];

function privateCrossPackageBoundary(packageName) {
  return {
    name: `${packageName}-uses-public-package-exports`,
    severity: "error",
    comment: `${packageName} must import other packages through @provena exports.`,
    from: { path: `^packages/${packageName}/` },
    to: {
      dependencyTypes: ["local"],
      dependencyTypesNot: publicAliasDependencyTypes,
      path: `^packages/(?!${packageName}/)`,
    },
  };
}

/** @type {import("dependency-cruiser").IConfiguration} */
const config = {
  forbidden: [
    {
      name: "no-circular-dependencies",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-unresolved-imports",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "packages-do-not-import-deployables",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "apps-use-public-package-exports",
      severity: "error",
      from: { path: "^apps/" },
      to: {
        dependencyTypes: ["local"],
        dependencyTypesNot: publicAliasDependencyTypes,
        path: "^packages/",
      },
    },
    {
      name: "deployables-do-not-import-each-other",
      severity: "error",
      from: {
        path: "^apps/web/",
        pathNot: ["^apps/web/e2e/outreach-enrichment-worker-fixture[.]ts$"],
      },
      to: { path: "^apps/workflows/" },
    },
    {
      name: "workflows-does-not-import-web",
      severity: "error",
      from: { path: "^apps/workflows/" },
      to: { path: "^apps/web/" },
    },
    {
      name: "workflows-does-not-import-testkit",
      severity: "error",
      from: {
        path: "^apps/workflows/src/",
        pathNot: ["[.](?:spec|test)[.](?:ts|tsx)$"],
      },
      to: { path: "^packages/testkit/" },
    },
    {
      name: "web-does-not-import-testkit",
      severity: "error",
      from: {
        path: "^apps/web/src/",
        pathNot: ["[.](?:spec|test)[.](?:ts|tsx)$", "^apps/web/src/test/"],
      },
      to: { path: "^packages/testkit/" },
    },
    {
      name: "domain-has-no-runtime-dependencies",
      severity: "error",
      from: { path: "^packages/domain/" },
      to: {
        dependencyTypes: [
          "core",
          "npm",
          "npm-bundled",
          "npm-dev",
          "npm-no-pkg",
          "npm-optional",
          "npm-peer",
          "npm-unknown",
        ],
      },
    },
    {
      name: "first-name-gender-table-has-one-importer",
      severity: "error",
      comment:
        "The first-name table is large and holds an inference about people. Only the checklist evaluator may import it; the domain barrel and both apps may not.",
      from: {
        path: "^(apps|packages)/",
        pathNot: [
          "^packages/domain/src/first-name-gender[.]ts$",
          "^packages/domain/test/first-name-gender(-table)?[.]test[.]ts$",
          "^packages/application/src/sourcing-checklist-evaluator[.]ts$",
          "^packages/application/test/sourcing-checklist-evaluator-inferred-gender[.]test[.]ts$",
        ],
      },
      to: { path: "^packages/domain/src/first-name-gender(-data)?[.]ts$" },
    },
    packageBoundary("agent-tools", [
      "agent-tools",
      "application",
      "contracts",
      "domain",
    ]),
    packageBoundary("domain", ["domain"]),
    packageBoundary("contracts", ["contracts", "domain"]),
    packageBoundary("application", ["application", "contracts", "domain"]),
    packageBoundary("database", ["application", "database", "domain"]),
    packageBoundary("integrations", [
      "application",
      "contracts",
      "domain",
      "integrations",
    ]),
    packageBoundary("config", ["config"]),
    packageBoundary("observability", ["observability"]),
    privateCrossPackageBoundary("agent-tools"),
    privateCrossPackageBoundary("application"),
    privateCrossPackageBoundary("config"),
    privateCrossPackageBoundary("contracts"),
    privateCrossPackageBoundary("database"),
    privateCrossPackageBoundary("domain"),
    privateCrossPackageBoundary("integrations"),
    privateCrossPackageBoundary("observability"),
    privateCrossPackageBoundary("testkit"),
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    enhancedResolveOptions: {
      conditionNames: ["types", "import", "node", "default"],
      exportsFields: ["exports"],
      mainFields: ["types", "module", "main"],
    },
    exclude: {
      path: "(^|/)(?:[.]next|coverage|node_modules|packages/database/src/generated/prisma|playwright-report|test-results)/",
    },
    moduleSystems: ["es6"],
    tsConfig: { fileName: "tsconfig.dependency-cruiser.json" },
  },
};

export default config;
