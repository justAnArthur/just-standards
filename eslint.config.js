// Lint for just-standards. ESLint until a stable Bun ships `bun lint` (it reads this same flat config); then the
// lint script moves to `bun lint`. Formatting is bun fmt's job, so no style rules here.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/node_modules/', '**/.next/', 'apps/web/app/.well-known/workflow/', 'apps/web/next-env.d.ts', '**/fixtures/**', 'docs/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-duplicate-imports': 'error',
    },
  },
)
