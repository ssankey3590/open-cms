// Cucumber.js configuration. `npm run test:bdd` runs every feature; pass paths or
// options after `--` (e.g. `npm run test:bdd -- features/entries/workflow.feature`,
// `-- --tags @wip`, `-- --dry-run` to list undefined steps without running anything).
//
// TypeScript runs through tsx (requireModule), and the npm script sets
// NODE_OPTIONS=--conditions=source so @opencms/shared resolves to its source, as in the
// server's dev and test runs.
const ci = Boolean(process.env.CI);

export default {
  // Features: Cucumber's default, features/**/*.feature.
  requireModule: ['tsx/cjs'],
  // env.ts first: it sets the environment and replaces the renderers before any server
  // module loads.
  require: ['support/env.ts', 'support/**/*.ts', 'steps/**/*.ts'],
  // Undefined or pending steps fail the run, so every scenario is really specified.
  strict: true,
  // Each worker starts its own in-memory MongoDB (support/hooks.ts).
  parallel: Number(process.env.BDD_PARALLEL ?? 4),
  format: ci
    ? ['progress', 'junit:junit.xml', 'html:reports/cucumber-report.html']
    : ['progress'],
  formatOptions: { snippetInterface: 'async-await' },
};
