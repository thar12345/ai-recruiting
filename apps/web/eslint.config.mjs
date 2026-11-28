import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const localizedTextPropName =
  "/^(?:alt|aria-(?:description|label|placeholder|roledescription|valuetext)|caption|children|copy|description|emptyMessage|errorMessage|eyebrow|heading|helperText|hint|label|legend|message|placeholder|subheading|subtitle|summary|successMessage|text|title|tooltip|[A-Za-z0-9]+(?:Caption|Description|Heading|Hint|Label|Message|Placeholder|Subheading|Text|Title|Tooltip))$/";
const localizedTextPropSelector = `JSXAttribute[name.name=${localizedTextPropName}]`;
const copyPolicyMessage =
  "User-facing copy must come from the locale message catalog.";
const integrationReexportRestrictions = [
  {
    selector:
      ":matches(ExportAllDeclaration, ExportNamedDeclaration)[source.value=/^@provena\\/integrations(?:\\/|$)/]",
    message:
      "Integration adapters cannot be re-exported from the web deployable.",
  },
];
// The web app streams a turn that `@provena/integrations/agent-chat/ai-sdk`
// runs, so it imports `ai` for stream helpers and types only. Every call that
// reaches a model stays in the one designated adapter file, and `@ai-sdk/*`
// provider packages never enter the web deployable.
const aiAllowedValueImports = [
  "createUIMessageStreamResponse",
  "parseJsonEventStream",
  "readUIMessageStream",
  "uiMessageChunkSchema",
];
const aiModelCallMessage =
  "The web app may import `ai` only for stream helpers and types; model calls belong to the designated agent chat adapter.";
// An allowlist, not a denylist: a new `ai` export is refused until reviewed.
// The TypeScript rule is used because it can allow type-only imports.
const aiImportRule = [
  "error",
  {
    paths: [
      {
        name: "ai",
        allowImportNames: aiAllowedValueImports,
        allowTypeImports: true,
        message: aiModelCallMessage,
      },
    ],
    patterns: [
      {
        group: ["ai/**"],
        message:
          "The web app cannot import `ai` subpaths: `ai/internal` and `ai/test` are not stream helpers.",
      },
    ],
  },
];
const aiSdkRestrictions = [
  {
    selector:
      ":matches(ExportAllDeclaration, ExportNamedDeclaration)[source.value=/^(?:ai|@ai-sdk\\/.+)$/]",
    message: "AI SDK exports cannot be re-exported from the web deployable.",
  },
  {
    selector: "ImportExpression[source.value=/^(?:ai|@ai-sdk\\/.+)$/]",
    message: aiModelCallMessage,
  },
  {
    selector:
      "ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/^(?:ai|@ai-sdk\\/.+)$/]",
    message: aiModelCallMessage,
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) > ImportDeclaration[source.value="@provena/integrations/agent-chat/ai-sdk"]',
    message:
      "Client Components cannot import the server-only agent chat model adapter.",
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) ImportExpression[source.value="@provena/integrations/agent-chat/ai-sdk"]',
    message:
      "Client Components cannot dynamically import the server-only agent chat model adapter.",
  },
  {
    selector: 'ImportDeclaration[source.value="ai"][specifiers.length=0]',
    message: aiModelCallMessage,
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) > ImportDeclaration[source.value="ai"][importKind!="type"]',
    message:
      "Client Components can import only types from `ai`; the stream helpers are server-side.",
  },
];
const clientJdAdapterRestrictions = [
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) > ImportDeclaration[source.value="@provena/integrations/jd-extraction"]',
    message:
      "Client Components cannot import the server-only JD extraction adapter.",
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) ImportExpression[source.value="@provena/integrations/jd-extraction"]',
    message:
      "Client Components cannot dynamically import the server-only JD extraction adapter.",
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked="@provena/integrations/jd-extraction"]',
    message:
      "Client Components cannot dynamically import the server-only JD extraction adapter.",
  },
];
const clientHeyReachAdapterRestrictions = [
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) > ImportDeclaration[source.value="@provena/integrations/heyreach/connection"]',
    message:
      "Client Components cannot import the server-only HeyReach connection adapter.",
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) ImportExpression[source.value="@provena/integrations/heyreach/connection"]',
    message:
      "Client Components cannot dynamically import the server-only HeyReach connection adapter.",
  },
  {
    selector:
      'Program:has(> ExpressionStatement[directive="use client"]) ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked="@provena/integrations/heyreach/connection"]',
    message:
      "Client Components cannot dynamically import the server-only HeyReach connection adapter.",
  },
];

// Slack's interactive subpath is the one provider execution the web app does
// (opening a modal and answering privately from the ingress route); compose is
// the Block Kit those answers are built from. Sending, posting cards and every
// other Slack Web API call stays behind `slack/execution`, workflows-only.
// esquery reads a selector regex between slashes, so that form escapes them.
const webIntegrationSubpaths = "[^/]+/ingress|slack/(?:interactive|compose)";
const webIntegrationSubpathsSelector =
  "[^/]+\\/ingress|slack\\/(?:interactive|compose)";

// A server-only adapter is reachable from exactly one designated server
// composition file, named by its subpath in selector and plain regex forms.
const designatedServerAdapters = Object.freeze({
  heyReachConnection: {
    plain: "heyreach/connection",
    selector: "heyreach\\/connection",
  },
  jdExtraction: { plain: "jd-extraction", selector: "jd-extraction" },
  slackImageCheck: {
    plain: "slack/image-check",
    selector: "slack\\/image-check",
  },
  agentChatModel: {
    plain: "agent-chat/ai-sdk",
    selector: "agent-chat\\/ai-sdk",
  },
});

// Confirming a proposed action is reachable from exactly one module, the web
// confirm Server Action, so no tool, route or other module can reach the confirm
// door. Two import paths lead to it and both are named here: the tool package's
// confirmation subpath (only the confirm action may import it) and the
// application's confirmation subpath (nothing in the web app may import it; the
// tool package's confirmation subpath imports it for the action). The action
// module itself is imported only by the chat components that render the card.
const confirmationModule = "@provena/agent-tools/confirmation";
const applicationConfirmationModule =
  "@provena/application/agent-proposal-confirmation";
const confirmationMessage =
  "Only the web confirm action may import the confirmation subpath, so nothing the model can call reaches the confirm door.";
const applicationConfirmationMessage =
  "The application's confirmation subpath is the confirm door itself; the web app reaches it only through the tool package's confirmation subpath.";
const confirmationActionMessage =
  "Only the chat components that render the proposed action card may import the confirm action, so no route, server module or turn runtime has a path to the confirm door.";
const confirmationDynamicRestrictions = (modules) => [
  ...modules.flatMap(([module, message]) => [
    {
      selector: `ImportExpression[source.value="${module}"]`,
      message,
    },
    {
      selector: `ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked="${module}"]`,
      message,
    },
  ]),
  {
    selector: "ImportExpression[source.value=/proposal-actions(?:\\.ts)?$/]",
    message: confirmationActionMessage,
  },
  {
    selector:
      "ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/proposal-actions(?:\\.ts)?$/]",
    message: confirmationActionMessage,
  },
];
const confirmationActionPatterns = [
  {
    group: [
      "@/features/chat/proposal-actions",
      "@/features/chat/proposal-actions.ts",
      "**/proposal-actions",
      "**/proposal-actions.ts",
    ],
    message: confirmationActionMessage,
  },
];

function webRestrictedDynamicImports(designated, options = {}) {
  const integrationModulePattern = designated
    ? `/^@provena\\/integrations(?:$|\\/(?!(?:${webIntegrationSubpathsSelector}|${designated.selector})$))/`
    : `/^@provena\\/integrations(?:$|\\/(?!(?:${webIntegrationSubpathsSelector})$))/`;
  const message =
    "Dynamic integration imports must use a reviewed web subpath and server-only composition boundary.";

  return [
    ...aiSdkRestrictions,
    ...confirmationDynamicRestrictions([
      [applicationConfirmationModule, applicationConfirmationMessage],
      ...(options.allowConfirmation
        ? []
        : [[confirmationModule, confirmationMessage]]),
    ]),
    {
      selector: 'ImportExpression[source.type!="Literal"]',
      message:
        "Computed dynamic imports are not statically reviewable in the web deployable.",
    },
    {
      selector: `ImportExpression[source.value=${integrationModulePattern}]`,
      message,
    },
    {
      selector: `ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${integrationModulePattern}]`,
      message,
    },
    {
      selector:
        "ImportExpression > TemplateLiteral[expressions.length>0] > TemplateElement[value.raw=/^@provena\\/integrations(?:\\/|$)/]",
      message,
    },
  ];
}

function webRestrictedImports(designated, options = {}) {
  const integrationSubpaths = designated
    ? `^@provena/integrations/(?!(?:${webIntegrationSubpaths}|${designated.plain})$)`
    : `^@provena/integrations/(?!(?:${webIntegrationSubpaths})$)`;

  return [
    "error",
    {
      paths: [
        {
          name: "@provena/config",
          message:
            "The config package has no root export; use a web-approved subpath.",
        },
        {
          name: "@provena/integrations",
          message:
            "The integrations package has no root export; use a reviewed subpath.",
        },
        {
          name: "@provena/testkit",
          message: "The web production boundary cannot import test-only code.",
        },
        {
          name: applicationConfirmationModule,
          message: applicationConfirmationMessage,
        },
        ...(options.allowConfirmation
          ? []
          : [{ name: confirmationModule, message: confirmationMessage }]),
      ],
      patterns: [
        {
          group: ["@ai-sdk/**"],
          message:
            "AI SDK provider packages belong to the integrations adapter, not the web deployable.",
        },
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
        {
          regex: "^@provena/config/(?!web-(?:public|readiness|server)$)",
          message:
            "The web deployable may import only its reviewed web config subpaths.",
        },
        {
          regex: integrationSubpaths,
          message:
            "The web deployable may import only provider ingress subpaths, the Slack interactive and compose subpaths, and the server-only JD resolver.",
        },
        {
          group: [
            "@provena/testkit/**",
            "@provena/workflows",
            "@provena/workflows/**",
          ],
          message:
            "The web production boundary cannot import worker or test code.",
        },
        ...(options.allowConfirmationAction ? [] : confirmationActionPatterns),
      ],
    },
  ];
}

const catalogBackedCopyRestrictions = [
  ...clientJdAdapterRestrictions,
  ...clientHeyReachAdapterRestrictions,
  {
    selector: `${localizedTextPropSelector}[value.type="Literal"][value.value=/\\S/]`,
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer > Literal[value=/\\S/]`,
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer > :matches(TemplateLiteral, BinaryExpression[operator="+"])`,
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer :matches(ConditionalExpression, LogicalExpression, ArrayExpression) > Literal[value=/\\S/]`,
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer :matches(ConditionalExpression, LogicalExpression, ArrayExpression) > :matches(TemplateLiteral, BinaryExpression[operator="+"])`,
    message: copyPolicyMessage,
  },
  {
    selector:
      ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(TemplateLiteral, BinaryExpression[operator="+"])',
    message: copyPolicyMessage,
  },
  {
    selector:
      ":matches(JSXElement, JSXFragment) > JSXExpressionContainer :matches(ConditionalExpression, LogicalExpression, ArrayExpression) > Literal[value=/\\S/]",
    message: copyPolicyMessage,
  },
  {
    selector:
      ':matches(JSXElement, JSXFragment) > JSXExpressionContainer :matches(ConditionalExpression, LogicalExpression, ArrayExpression) > :matches(TemplateLiteral, BinaryExpression[operator="+"])',
    message: copyPolicyMessage,
  },
  {
    selector:
      ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > CallExpression > ArrowFunctionExpression[expression=true] > :matches(Literal[value=/\\S/], TemplateLiteral, BinaryExpression[operator="+"])',
    message: copyPolicyMessage,
  },
  {
    selector:
      ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > CallExpression > :matches(ArrowFunctionExpression, FunctionExpression) > BlockStatement > ReturnStatement > :matches(Literal[value=/\\S/], TemplateLiteral, BinaryExpression[operator="+"])',
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer > CallExpression > ArrowFunctionExpression[expression=true] > :matches(Literal[value=/\\S/], TemplateLiteral, BinaryExpression[operator="+"])`,
    message: copyPolicyMessage,
  },
  {
    selector: `${localizedTextPropSelector} > JSXExpressionContainer > CallExpression > :matches(ArrowFunctionExpression, FunctionExpression) > BlockStatement > ReturnStatement > :matches(Literal[value=/\\S/], TemplateLiteral, BinaryExpression[operator="+"])`,
    message: copyPolicyMessage,
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
      "src/test/**",
    ],
    rules: {
      "no-restricted-imports": webRestrictedImports(null),
      "@typescript-eslint/no-restricted-imports": aiImportRule,
      "no-restricted-syntax": [
        "error",
        ...webRestrictedDynamicImports(null),
        ...integrationReexportRestrictions,
      ],
    },
  },
  {
    files: ["src/features/chat/components/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
      "src/test/**",
    ],
    rules: {
      "no-restricted-imports": webRestrictedImports(null, {
        allowConfirmationAction: true,
      }),
    },
  },
  {
    files: ["src/features/chat/proposal-actions.ts"],
    rules: {
      "no-restricted-imports": webRestrictedImports(null, {
        allowConfirmation: true,
      }),
      "no-restricted-syntax": [
        "error",
        ...webRestrictedDynamicImports(null, { allowConfirmation: true }),
        ...integrationReexportRestrictions,
        ...catalogBackedCopyRestrictions,
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
      "src/app/api/**",
      "src/features/chat/proposal-actions.ts",
      "src/test/**",
    ],
    rules: {
      "react/jsx-no-literals": [
        "error",
        {
          ignoreProps: true,
          noStrings: true,
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...webRestrictedDynamicImports(null),
        ...integrationReexportRestrictions,
        ...catalogBackedCopyRestrictions,
      ],
    },
  },
  ...[
    [
      "src/server/job-description-resolver.ts",
      designatedServerAdapters.jdExtraction,
    ],
    [
      "src/server/slack-card-image-check.ts",
      designatedServerAdapters.slackImageCheck,
    ],
    ["src/server/agent-chat-model.ts", designatedServerAdapters.agentChatModel],
    [
      "src/server/heyreach-connection.ts",
      designatedServerAdapters.heyReachConnection,
    ],
  ].map(([file, designated]) => ({
    files: [file],
    ignores: ["src/**/*.test.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": webRestrictedImports(designated),
      "@typescript-eslint/no-restricted-imports": aiImportRule,
      "no-restricted-syntax": [
        "error",
        ...webRestrictedDynamicImports(designated),
        ...integrationReexportRestrictions,
        ...catalogBackedCopyRestrictions,
      ],
    },
  })),
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
