// Run every existing release regression suite even if an earlier suite fails.
 // Keep the release gate strict: one failing suite prevents deployment.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = [
  "tests/ui-smoke.mjs",
  "tests/shell-cache.mjs",
  "tests/bootstrap-performance.mjs",
  "tests/write-performance.mjs",
  "tests/keyboard-lab.mjs",
  "tests/v99-household-first.mjs",
  "tests/no-login-household.mjs",
  "tests/receipt-baseline.mjs",
  "tests/receipt-pricing.mjs",
  "research/receipt-ml/test.mjs",
  "tests/receipt-seven-case-acceptance.mjs",
  "tests/receipt-layout-p1.mjs",
  "tests/receipt-prompt-p3.mjs",
  "tests/production-build.mjs",
  "tests/trial-sheet-schema-cutover.mjs",
  "tests/schema-v2.mjs",
  "tests/gas-execution-result.mjs",
  "tests/v94-local-snapshot-upgrade.mjs",
  "tests/production-release-guards.mjs",
  "tests/production-v94-converter.mjs",
  "tests/production-v94-cutover-runner.mjs",
  "tests/production-final-gas-verify.mjs",
  "tests/production-v94-owner-manual-workflow.mjs"
];
const failed = [];
for (const suite of suites) {
  console.log('\n=== Regression: ' + suite + ' ===');
  const result = spawnSync(process.execPath, [suite], {cwd: root, stdio: 'inherit'});
  if (result.error || result.status !== 0) {
    const reason = result.error?.message || (result.signal ? 'signal ' + result.signal : 'exit ' + result.status);
    failed.push(suite + ' (' + reason + ')');
    console.error('FAILED: ' + failed[failed.length - 1]);
  } else {
    console.log('PASSED: ' + suite);
  }
}
console.log('\nRegression suites: ' + (suites.length - failed.length) + '/' + suites.length + ' passed');
if (failed.length) {
  console.error('Failed suites:\n' + failed.map(s => '- ' + s).join('\n'));
  process.exitCode = 1;
}
