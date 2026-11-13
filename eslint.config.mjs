import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import tseslint from "typescript-eslint";

const publicBoundaryPatterns = [
  {
    group: [
      "@provena/*/src",
      "@provena/*/src/**",
      "@provena/*/generated",
      "@provena/*/generated/**",
    ],
    message:
      "Import the package's reviewed public export instead of a private path.",
  },
];

const restrictedPackageRoots = [
  {
    name: "@provena/config",
    message:
      "This package intentionally has no root export; use a reviewed subpath.",
  },
  {
    name: "@provena/integrations",
    message:
      "This package intentionally has no root export; use a reviewed subpath.",
  },
];

function restrictedImportsWithPaths(extraPaths, ...patterns) {
  return [
    "error",
    {
      paths: [...restrictedPackageRoots, ...extraPaths],
      patterns: [...publicBoundaryPatterns, ...patterns],
    },
  ];
}

function restrictedImports(...patterns) {
  return restrictedImportsWithPaths([], ...patterns);
}

/**
 * Application exports an agent tool must never import. Keep this list equal to
 * `agentToolNeverCapabilities`; `scripts/architecture/verify-boundaries.ts`
 * fails when they differ.
 */
const agentToolNeverImports = {
  name: "@provena/application",
  importNames: [
    "listActiveAllowlistMembers",
    "addAllowlistMember",
    "revokeAllowlistMember",
    "MemberAdministrationPort",
    "admitSendingReleaseEffect",
    "requiresSendingReleaseEffectAdmission",
    "SendingReleaseEffectAdmissionPort",
    "parseAuthorizeSlackActionInput",
    "parseAuthorizeSlackActionResult",
    "parseRecordSubmissionDecisionInput",
    "parseRecordSubmissionDecisionResult",
    "parseRecordSubmissionDecisionCorrectionInput",
    "parseRecordSubmissionDecisionCorrectionResult",
    "SlackDecisionIngressPort",
    "SlackDecisionCorrectionPort",
    "updateSubmissionDecisionCard",
  ],
  message:
    "An agent tool is a Member's delegate: it cannot administer Members, hold sending authority or record a client's Slack decision.",
};

function internalPackages(...packageNames) {
  return {
    group: packageNames.map((packageName) => `@provena/${packageName}`),
    message:
      "This dependency crosses the package's allowed architecture layer.",
  };
}

const frameworkImports = {
  group: [
    "@ai-sdk/**",
    "@prisma/**",
    "@slack/**",
    "ai",
    "ai/**",
    "inngest",
    "inngest/**",
    "next",
    "next/**",
    "openai",
    "openai/**",
    "react",
    "react/**",
  ],
  message:
    "Framework and provider SDKs are not allowed in this architecture layer.",
};

export default defineConfig([
  globalIgnores(["**/node_modules/**", "**/.next/**", "**/src/generated/**"]),
  ...tseslint.configs.recommended,
  prettier,
  {
    files: ["packages/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(
        {
          group: ["@provena/*"],
          message:
            "The domain package cannot depend on another Provena package.",
        },
        frameworkImports,
      ),
    },
  },
  {
    files: ["packages/contracts/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(
        internalPackages(
          "application",
          "config",
          "database",
          "integrations",
          "observability",
          "testkit",
        ),
        frameworkImports,
      ),
    },
  },
  {
    files: ["packages/application/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(
        internalPackages(
          "config",
          "database",
          "integrations",
          "observability",
          "testkit",
        ),
        frameworkImports,
      ),
    },
  },
  {
    files: ["packages/agent-tools/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImportsWithPaths(
        [agentToolNeverImports],
        internalPackages(
          "config",
          "database",
          "integrations",
          "observability",
          "testkit",
        ),
        frameworkImports,
        {
          group: ["ai", "ai/**", "@ai-sdk/**"],
          message: "Model SDKs belong to the host app, not the tool layer.",
        },
      ),
    },
  },
  {
    files: ["packages/database/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(
        internalPackages(
          "config",
          "contracts",
          "integrations",
          "observability",
          "testkit",
        ),
        {
          group: ["@slack/**", "next", "next/**", "react", "react/**"],
          message:
            "Database adapters cannot depend on UI or provider runtimes.",
        },
      ),
    },
  },
  {
    files: ["packages/integrations/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(
        internalPackages("config", "database", "observability", "testkit"),
        {
          group: ["next", "next/**", "react", "react/**"],
          message: "Provider adapters cannot depend on deployable or UI code.",
        },
      ),
    },
  },
  {
    files: ["packages/config/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports({
        group: ["@provena/*"],
        message: "Runtime configuration cannot depend on product packages.",
      }),
    },
  },
  {
    files: ["packages/observability/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports({
        group: ["@provena/*"],
        message: "Observability cannot own domain or provider behavior.",
      }),
    },
  },
  {
    files: ["packages/testkit/**/*.ts"],
    rules: {
      "no-restricted-imports": restrictedImports(),
    },
  },
]);
