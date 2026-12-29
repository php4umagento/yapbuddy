import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Lets existing `@next/next/no-img-element` disable comments parse without the Next plugin. */
const nextPlugin = {
  rules: {
    "no-img-element": {
      meta: {
        type: "suggestion",
        schema: [],
        messages: { noImg: "Use next/image instead of <img>." },
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (node.name.type === "JSXIdentifier" && node.name.name === "img") {
              context.report({ node, messageId: "noImg" });
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/node_modules/**",
      "**/coverage/**",
      "firmware/**",
      "integrations/**",
      "**/.venv*/**",
      "**/.pio-venv/**",
      "**/.pio-home/**",
      "apps/web/public/**",
      "apps/web/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "@next/next": nextPlugin,
    },
    rules: {
      // Keep the classic hooks gate. The React Compiler rules in the plugin's
      // recommended set need a dedicated UI rewrite and stay off for now.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@next/next/no-img-element": "off",
    },
    linterOptions: {
      reportUnusedDisableDirectives: "off",
    },
  },
);
