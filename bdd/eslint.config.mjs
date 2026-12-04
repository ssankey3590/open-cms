import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Same base rules as server/eslint.config.mjs.
export default defineConfig([
  globalIgnores(['reports']),
  {
    files: ['**/*.ts', '**/*.mjs'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
])
