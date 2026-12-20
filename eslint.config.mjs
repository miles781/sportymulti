// BLD-4: ESLint with typescript-eslint, no-innerHTML, no-shadow, strict.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'out/', 'node_modules/', 'spikes/', 'coverage/', 'src/shell/**'] },
  js.configs.recommended,
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', 'src/shared/**/*.ts', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly', process: 'readonly', URL: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly',
        setInterval: 'readonly', clearInterval: 'readonly',
        require: 'readonly', module: 'readonly', Buffer: 'readonly',
      },
    },
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-innerjs': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-shadow': 'error',
      eqeqeq: ['error', 'smart'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-innerhtml': 'off', // not a core rule; handled by the custom test
      'no-unsanitized/property': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'warn',
    },
  },
  {
    files: ['src/shell/**/*.js'],
    languageOptions: {
      globals: {
        window: 'readonly', document: 'readonly', navigator: 'readonly',
        location: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly', ResizeObserver: 'readonly',
        console: 'readonly',
      },
    },
    rules: { 'no-undef': 'off', '@typescript-eslint/no-unused-expressions': 'off' },
  },
  {
    // BLD-4: Node tooling scripts (scripts/, test/integration) — ESM with Node globals.
    files: ['scripts/**/*.mjs', 'test/**/*.mjs', 'test/**/*.mts'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        console: 'readonly', process: 'readonly', URL: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly',
        setInterval: 'readonly', clearInterval: 'readonly',
        Buffer: 'readonly', require: 'readonly', module: 'readonly',
      },
    },
  },
  {
    files: ['test/**', 'spikes/**', 'scripts/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-new-func': 'off',
      'no-useless-escape': 'off',
      'no-shadow': 'off',
    },
  },
);
