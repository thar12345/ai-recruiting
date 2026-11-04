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
  jdExtraction: { plain: "jd-extraction", selector: "jd-extraction" },
  slackImageCheck: {
    plain: "slack/image-check",
    selector: "slack\\/image-check",
  },
});

function webRestrictedDynamicImports(designated) {
  const integrationModulePattern = designated
    ? `/^@provena\\/integrations(?:$|\\/(?!(?:${webIntegrationSubpathsSelector}|${designated.selector})$))/`
    : `/^@provena\\/integrations(?:$|\\/(?!(?:${webIntegrationSubpathsSelector})$))/`;
  const message =
    "Dynamic integration imports must use a reviewed web subpath and server-only composition boundary.";

  return [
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

function webRestrictedImports(designated) {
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
      ],
      patterns: [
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
      ],
    },
  ];
}

const catalogBackedCopyRestrictions = [
  ...clientJdAdapterRestrictions,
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
      "no-restricted-syntax": [
        "error",
        ...webRestrictedDynamicImports(null),
        ...integrationReexportRestrictions,
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
      "src/app/api/**",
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
  ].map(([file, designated]) => ({
    files: [file],
    ignores: ["src/**/*.test.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": webRestrictedImports(designated),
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
