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
    "switchReviewedCandidateToApproved",
    "switchReviewedCandidateToRejected",
    "loadCandidateDecisionSwitches",
    "CandidateDecisionSwitchPort",
  ],
  message:
    "An agent tool is a Member's delegate: it cannot administer Members, hold sending authority, record a client's Slack decision or change a decision a Member made.",
};

/**
 * What an agent tool must never name outside `src/confirmation/`: the commands
 * that start a sourcing run or decide a candidate from an approved proposal. A tool can only propose;
 * starting what a Member confirmed is the confirmation subpath's job, and only
 * the web confirm action imports that. Keep this list equal to
 * `agentToolConfirmationNames` in `scripts/architecture/verify-boundaries.ts`.
 */
const agentToolConfirmationImports = {
  name: "@provena/application",
  importNames: [
    "activateRole",
    "activateRoleForSourcing",
    "approveAndRunSourcingProposal",
    "approveReviewedCandidate",
    "archiveRole",
    "rejectReviewedCandidate",
    "requestExaSourcingRun",
    "requestSourcingRun",
  ],
  message:
    "Only the confirmation subpath may start a sourcing run, decide a candidate or change a Role's status; a tool can only propose.",
};

/** The one import path to the confirm and settle doors, apart from the tool package's own subpath. */
const applicationConfirmationSubpath = {
  group: ["@provena/application/agent-proposal-confirmation"],
  message:
    "The application's confirmation subpath is the confirm door; only the tool package's src/confirmation and the database adapter import it.",
};

const agentToolConfirmationPatterns = {
  group: [
    "**/confirmation",
    "**/confirmation/**",
    "@provena/agent-tools/confirmation",
  ],
  message:
    "Nothing in the tool layer outside src/confirmation may import the confirmation subpath.",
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
    files: ["packages/agent-tools/src/**/*.ts"],
    ignores: ["packages/agent-tools/src/confirmation/**"],
    rules: {
      "no-restricted-imports": restrictedImportsWithPaths(
        [agentToolNeverImports, agentToolConfirmationImports],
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
        agentToolConfirmationPatterns,
        applicationConfirmationSubpath,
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
        applicationConfirmationSubpath,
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
