/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import globals from 'globals'
import sharedConfig from '../../packages/shared/eslint.config.js'

export default [
  ...sharedConfig,
  {
    // test-browser/ is not tidied yet
    ignores: ['types/**', 'work/**', 'package/dist/**', 'test-browser/**'],
  },
  {
    // The code runs in a browser, in Node (build and tests) or in both, so the globals of both are known
    languageOptions: {
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    rules: {
      // This tree is written with 2 spaces and without semicolons
      '@stylistic/indent': 'off',
      '@stylistic/semi': ['error', 'never'],
      'max-len': ['error', { code: 160, ignoreUrls: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    // Tests throw plain objects, as a browser or a library does, to see what the code makes of them
    files: ['**/*.test.js', '**/*.fixture.js'],
    rules: { 'no-throw-literal': 'off' },
  },
  {
    // NOTE: a few lines of these two files are still longer than 160
    files: ['adapter/misskey.js', 'kit/misskey/page.js'],
    rules: { 'max-len': ['warn', { code: 160, ignoreUrls: true }] },
  },
]
