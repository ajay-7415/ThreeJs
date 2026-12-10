import js from '@eslint/js';
import globals from 'globals';
import noHotPathAlloc from './eslint-rules/no-hot-path-alloc.js';

const local = { rules: { 'no-hot-path-alloc': noHotPathAlloc } };

export default [
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },

  js.configs.recommended,

  {
    files: ['src/**/*.js', 'shared/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser }
    },
    plugins: { local },
    rules: {
      'local/no-hot-path-alloc': 'error',
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'prefer-const': 'warn',
      eqeqeq: ['error', 'smart']
    }
  },

  {
    files: ['tests/**/*.js', 'scripts/**/*.{js,mjs}', 'eslint-rules/**/*.js', 'server/**/*.js', '*.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser }
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }]
    }
  }
];
