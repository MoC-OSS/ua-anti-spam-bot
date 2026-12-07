import { defineConfig } from 'eslint/config';

import nodeConfigs from './.eslint/node.eslint.mjs';
import vitestEslint from './.eslint/vitest.eslint.mjs';
import zodEslint from './.eslint/zod.eslint.mjs';

export default defineConfig([
  // Apply this config to js and ts files only
  {
    name: 'Source Files to scan',
    files: ['**/*.{js,mjs,cjs,ts}'],
  },
  // Extra ignores (migrated from .eslintignore)
  {
    ignores: ['.husky/**', '.vscode/**', 'dist/**', 'e2e/.local/**', 'temp/**', 'dataset/**/*.js', 'benchmarks/**'],
  },
  // Node config
  ...nodeConfigs,
  // Vitest rules for testing
  ...vitestEslint,
  // Zod rules
  ...zodEslint,
  // The local e2e harness runs from dev dependencies only
  {
    name: 'e2e-harness',
    files: ['e2e/**'],
    rules: {
      'import/no-extraneous-dependencies': ['error', { devDependencies: true }],
    },
  },
]);
