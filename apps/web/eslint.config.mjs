import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const localizedTextPropName =
  "/^(?:alt|aria-(?:description|label|placeholder|roledescription|valuetext)|caption|children|copy|description|emptyMessage|errorMessage|eyebrow|heading|helperText|hint|label|legend|message|placeholder|subheading|subtitle|summary|successMessage|text|title|tooltip|[A-Za-z0-9]+(?:Caption|Description|Heading|Hint|Label|Message|Placeholder|Subheading|Text|Title|Tooltip))$/";
const localizedTextPropSelector = `JSXAttribute[name.name=${localizedTextPropName}]`;
const copyPolicyMessage =
  "User-facing copy must come from the locale message catalog.";

const catalogBackedCopyRestrictions = [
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
      "no-restricted-imports": [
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
                "The integrations package has no root export; use a provider ingress subpath.",
            },
            {
              name: "@provena/testkit",
              message:
                "The web production boundary cannot import test-only code.",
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
              regex: "^@provena/integrations/(?![^/]+/ingress$)",
              message:
                "The web deployable may import only provider ingress subpaths.",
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
      "no-restricted-syntax": ["error", ...catalogBackedCopyRestrictions],
    },
  },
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
