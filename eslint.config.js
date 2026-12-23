import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/coverage/**",
      "**/dist/**",
      "bundles/*/impl/**",
      "**/.test-work/**",
      "**/.cache/**",
      "**/.content-*/**",
      "**/.ipab-*-build-*/**",
      "**/.ipab-app-*/**",
      ".turbo/**",
      "bundles/ipab-eval/runs/**",
      "bundles/ipab-eval/scores/**",
      "bundles/ipab-eval/compares/**",
      "bundles/ipab-eval/images/copilot-base/pmo-skill/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: ["**/*.{ts,tsx}"],
  })),
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-confusing-void-expression": "error",
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/only-throw-error": "error",
    },
  },
  {
    files: [
      "packages/*/src/ui/**/*.{ts,tsx}",
      "bundles/*/src/view/**/*.{ts,tsx}",
      "bundles/*/src/web/**/*.{ts,tsx}",
      "packages/*/test/**/*.tsx",
      "bundles/*/test/**/*.tsx",
    ],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      globals: globals.node,
    },
  },
);
