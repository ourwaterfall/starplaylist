import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', '.playwright-cli/**/*', '.cadence-media/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
