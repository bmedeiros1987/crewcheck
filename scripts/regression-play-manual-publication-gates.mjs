import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const policies = [
  { path: '.github/workflows/android.yml', job: 'publish-internal-drafts', input: 'publish_internal_drafts' },
  { path: '.github/workflows/crewlife-companion-play.yml', job: 'publish-internal', input: 'publish_internal' },
  { path: '.github/workflows/crewwatch-play-internal.yml', job: 'publish-wear-internal', input: 'publish_internal' },
];

function publishCondition(source, job) {
  const marker = '\n  ' + job + ':\n';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'publish job not found: ' + job);
  const tail = source.slice(start + marker.length);
  const match = tail.match(/\n    if:\s*([^\n]+)/);
  assert.ok(match, 'publish condition not found: ' + job);
  return match[1].trim();
}

for (const policy of policies) {
  const source = fs.readFileSync(policy.path, 'utf8');
  const condition = publishCondition(source, policy.job);
  assert.match(condition, /github\.ref == 'refs\/heads\/main'/, policy.job + ' must remain main-only');
  assert.match(condition, /github\.event_name == 'workflow_dispatch'/, policy.job + ' must require explicit workflow dispatch');
  assert.ok(condition.includes('inputs.' + policy.input), policy.job + ' must require explicit publish input');
  assert.doesNotMatch(condition, /github\.event_name == 'push'/, policy.job + ' must never publish on a main push');

  const inputStart = source.indexOf(policy.input + ':');
  assert.ok(inputStart >= 0, 'workflow_dispatch input missing: ' + policy.input);
  const inputSlice = source.slice(inputStart, inputStart + 260);
  assert.match(inputSlice, /default:\s*false/, policy.input + ' must default to false');
}

console.log('PASS: all Google Play internal publishers require explicit manual dispatch');

// Version allocation itself opens temporary Play edits: never run it on web push/PR.
const android = fs.readFileSync('.github/workflows/android.yml', 'utf8');
const allocationCondition = "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.publish_internal_drafts";
function assertAllocationGuard(condition) {
  assert.equal(condition, allocationCondition, 'Play version allocation must remain main-only and manual-only');
}
for (const step of ['Install Play API client for version allocation', 'Allocate live Play version codes']) {
  const start = android.indexOf('      - name: ' + step + '\n');
  assert.ok(start >= 0, 'allocation step missing: ' + step);
  const tail = android.slice(start).split('\n      - ', 1)[0];
  const condition = tail.match(/\n        if: ([^\n]+)/)?.[1];
  assertAllocationGuard(condition);
  const evaluate = new Function('github','inputs', 'return (' + condition + ');');
  for (const ref of ['refs/heads/main', 'refs/heads/test']) {
    for (const event_name of ['push', 'pull_request', 'workflow_dispatch']) {
      for(const publish_internal_drafts of [false,true])assert.equal(evaluate({ ref, event_name },{publish_internal_drafts}), ref === 'refs/heads/main' && event_name === 'workflow_dispatch' && publish_internal_drafts);
    }
  }
}
assert.throws(() => assertAllocationGuard("github.ref == 'refs/heads/main'"));
assert.throws(() => assertAllocationGuard("github.event_name == 'workflow_dispatch'"));
console.log('PASS: Play allocator excluded from push/PR; build-only dispatch skips Play imports/allocation; explicit publishing dispatch remains gated');

// Companion contract changes also trigger this workflow on main. Even opening a
// temporary Play edit must require the explicit operator publishing decision.
const companion = fs.readFileSync('.github/workflows/crewlife-companion-play.yml', 'utf8');
const companionAllocationCondition = "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.publish_internal && env.SAMSUNG_SDK_READY == 'true'";
function assertCompanionAllocationGuard(condition) {
  assert.equal(condition, companionAllocationCondition, 'Companion allocation must remain manual-only with a ready SDK');
}
for (const step of ['Install Play API client', 'Allocate live Companion version']) {
  const start = companion.indexOf('      - name: ' + step + '\n');
  assert.ok(start >= 0, 'Companion allocation step missing: ' + step);
  const tail = companion.slice(start).split('\n      - ', 1)[0];
  const condition = tail.match(/\n        if: ([^\n]+)/)?.[1];
  assertCompanionAllocationGuard(condition);
  const evaluate = new Function('github', 'inputs', 'env', 'return (' + condition + ');');
  for (const ref of ['refs/heads/main', 'refs/heads/test']) {
    for (const event_name of ['push', 'pull_request', 'workflow_dispatch']) {
      for (const publish_internal of [false, true]) {
        for (const SAMSUNG_SDK_READY of ['false', 'true']) {
          assert.equal(evaluate({ref, event_name}, {publish_internal}, {SAMSUNG_SDK_READY}),
            ref === 'refs/heads/main' && event_name === 'workflow_dispatch' && publish_internal && SAMSUNG_SDK_READY === 'true');
        }
      }
    }
  }
}
assert.throws(() => assertCompanionAllocationGuard("github.ref == 'refs/heads/main' && env.SAMSUNG_SDK_READY == 'true'"));
console.log('PASS: Companion Play imports/allocation excluded from push/PR and build-only dispatch');

// A pull request is verified on its own commit; only main's Android runs speak for main.
const gate = fs.readFileSync('.github/workflows/priority-0-release-gate.yml', 'utf8');
assert.match(gate, /\n  workflow_run:\n(?:    .*\n)*    branches: \[main\]\n/, 'the main gate listens only to runs of main');
const gateCondition = gate.match(/\n  verify-signed-release:\n[\s\S]*?\n    if: ([^\n]+)/)?.[1];
const pullRequestCondition = publishCondition(android, 'verify-pull-request-bundles');
const holds = (condition, github) => new Function('github', 'always', `return Boolean(${condition});`)(github, () => true);
const fromRun = event => ({ event_name: 'workflow_run', event: { workflow_run: { event } } });
assert.equal(holds(gateCondition, fromRun('push')), true, 'main stays blocked by its own Android run');
assert.equal(holds(gateCondition, fromRun('workflow_dispatch')), true);
assert.equal(holds(gateCondition, { event_name: 'workflow_dispatch', event: {} }), true, 'manual verification stays');
assert.equal(holds(gateCondition, fromRun('pull_request')), false, 'a fork branch named main does not speak for main');
const pullRequest = (event_name, source) => ({ event_name, repository: 'owner/app', event: { pull_request: { head: { repo: { full_name: source } } } } });
assert.equal(holds(pullRequestCondition, pullRequest('pull_request', 'owner/app')), true);
assert.equal(holds(pullRequestCondition, pullRequest('pull_request', 'fork/app')), false, 'a fork has no signed build to verify');
assert.equal(holds(pullRequestCondition, pullRequest('push', 'owner/app')), false);
assert.match(pullRequestCondition, /^always\(\) && /, 'a failed or skipped build must fail this check, not skip it');
const evidence = source => source.match(/for artifact in ([^;]+); do\n\s+jq -e [^\n]+/)?.[0].replace(/\s+/g, ' ');
assert.ok(evidence(gate));
assert.equal(evidence(android), evidence(gate), 'both checks require the same bundles');

// Run the actual steps of both checks against a local stand-in for the GitHub API: a real failure stays red.
const bundles = ['CrewCheck-mobile-AAB', 'CrewCheck-WearOS-AAB', 'CrewCheck-WatchFace-AAB', 'CrewCheck-verified-play-bundles'];
const stepScript = (source, name) => {
  const step = source.split(`      - name: ${name}\n`)[1]?.split(/\n      - |\n  \S/)[0];
  assert.ok(step, 'gate step missing: ' + name);
  return step.split('        run: |\n')[1].replace(/^ {10}/gm, '').replaceAll('${{ steps.resolve.outputs.run_id }}', '1').replace(/\$\{\{[^}]*\}\}/g, 'synthetic');
};
const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-gate-'));
fs.writeFileSync(path.join(fakeBin, 'gh'), `#!/bin/sh
case "$*" in
  */artifacts*) printf '%s' "$FAKE_ARTIFACTS" ;;
  *.conclusion*) echo "$FAKE_CONCLUSION" ;;
  *.path*) echo .github/workflows/android.yml ;;
  *) echo synthetic ;;
esac
`, { mode: 0o755 });
const passes = (script, conclusion, artifacts) => spawnSync('bash', ['-c', script], { env: {
  PATH: `${fakeBin}:${process.env.PATH}`, REPOSITORY: 'owner/app', GITHUB_REPOSITORY: 'owner/app', GITHUB_RUN_ID: '1',
  GITHUB_OUTPUT: path.join(fakeBin, 'output'), GITHUB_STEP_SUMMARY: path.join(fakeBin, 'summary'),
  BUILD_RESULT: conclusion, FAKE_CONCLUSION: conclusion, FAKE_ARTIFACTS: JSON.stringify({ artifacts }),
} }).status === 0;
try {
  const complete = bundles.map(name => ({ name, expired: false, size_in_bytes: 1 }));
  const mainResult = stepScript(gate, 'Confirm Android workflow succeeded'), mainBundles = stepScript(gate, 'Verify complete bundle set from the signed workflow');
  const onPullRequest = stepScript(android, 'Confirm the signed build and its complete bundle set');
  assert.equal(passes(mainResult, 'success', complete) && passes(mainBundles, 'success', complete), true, 'main passes with a green build and four bundles');
  assert.equal(passes(onPullRequest, 'success', complete), true, 'a pull request passes with a green build and four bundles');
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    assert.equal(passes(mainResult, conclusion, complete), false, `main: ${conclusion} stays red`);
    assert.equal(passes(onPullRequest, conclusion, complete), false, `pull request: ${conclusion} stays red`);
  }
  for (const name of bundles) {
    for (const [label, artifacts] of [['missing', complete.filter(item => item.name !== name)], ['expired', complete.map(item => item.name === name ? { ...item, expired: true } : item)], ['empty', complete.map(item => item.name === name ? { ...item, size_in_bytes: 0 } : item)]]) {
      assert.equal(passes(mainBundles, 'success', artifacts), false, `main: ${label} ${name} stays red`);
      assert.equal(passes(onPullRequest, 'success', artifacts), false, `pull request: ${label} ${name} stays red`);
    }
  }
} finally { fs.rmSync(fakeBin, { recursive: true, force: true }); }
console.log('PASS: Priority 0 evidence is required on main and on each pull request, each on its own commit');
