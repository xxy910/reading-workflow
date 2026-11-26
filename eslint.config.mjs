import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  { ignores: ["dist/**"] },
  ...obsidianmd.configs.recommendedWithLocalesEn,
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "obsidianmd/no-unsupported-api": "error",
      "obsidianmd/ui/sentence-case": ["error", { brands: ["Obsidian", "ReadFlow", "Reading Workflow", "To Read", "YAML"] }],
    },
  },
  {
    files: ["src/en.ts"],
    rules: {
      "obsidianmd/ui/sentence-case-locale-module": ["error", { brands: ["Obsidian", "ReadFlow", "Reading Workflow", "To Read", "YAML"] }],
    },
  },
  {
    files: ["src/settings.ts"],
    rules: {
      "obsidianmd/settings-tab/prefer-setting-definitions": "off",
    },
  },
];
