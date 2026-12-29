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

// The check is a job of the build it verifies, so it can only land on the commit that was built.
const gate = fs.readFileSync('.github/workflows/priority-0-release-gate.yml', 'utf8');
const triggers = gate.split(/\non:\n/)[1].split(/\n(?=\S)/)[0].match(/^  \w+(?=:)/gm).map(item => item.trim());
assert.deepEqual(triggers, ['workflow_dispatch'], 'an older run must never write a check on the current main commit');
assert.equal(publishCondition(gate, 'verify-signed-release'), "github.ref == 'refs/heads/main'");
const buildCondition = publishCondition(android, 'verify-signed-bundles');
const holds = github => new Function('github', 'always', `return Boolean(${buildCondition});`)(github, () => true);
const onEvent = (event_name, source) => ({ event_name, repository: 'owner/app', event: event_name === 'pull_request' ? { pull_request: { head: { repo: { full_name: source } } } } : {} });
assert.equal(holds(onEvent('push')), true, 'main is verified in its own build');
assert.equal(holds(onEvent('workflow_dispatch')), true);
assert.equal(holds(onEvent('pull_request', 'owner/app')), true);
assert.equal(holds(onEvent('pull_request', 'fork/app')), false, 'a fork has no signed build to verify');
assert.match(buildCondition, /^always\(\) && /, 'a failed or skipped build must fail this check, not skip it');
const jobNeeds = job => android.split(`\n  ${job}:\n`)[1].match(/\n?    needs: ([^\n]+)/)[1];
assert.equal(jobNeeds('verify-signed-bundles'), 'build');
assert.equal(jobNeeds('publish-internal-drafts'), '[build, verify-signed-bundles]', 'publishing also waits for the evidence');
const evidence = source => source.match(/for artifact in ([^;]+); do\n\s+jq -e [^\n]+/)?.[0].replace(/\s+/g, ' ');
assert.ok(evidence(gate));
assert.equal(evidence(android), evidence(gate), 'both checks require the same bundles');

// Run the actual steps of both checks against a local stand-in for the GitHub API: a real failure stays red.
const bundles = ['CrewCheck-mobile-AAB', 'CrewCheck-WearOS-AAB', 'CrewCheck-WatchFace-AAB', 'CrewCheck-verified-play-bundles'];
const stepScript = (source, name) => {
  const step = source.split(`      - name: ${name}\n`)[1]?.split(/\n      - |\n  \S/)[0];
  assert.ok(step, 'gate step missing: ' + name);
  return step.split('        run: |\n')[1].replace(/^ {10}/gm, '');
};
const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-gate-'));
fs.writeFileSync(path.join(fakeBin, 'gh'), `#!/bin/sh
echo "$*" >> "$FAKE_CALLS"
case "$*" in
  */artifacts*) printf '%s' "$FAKE_ARTIFACTS" ;;
  *head_repository*) printf '%s' "$FAKE_RUN" | jq -r "$4" ;;
  *.conclusion*) echo "$FAKE_CONCLUSION" ;;
  *.path*) echo .github/workflows/android.yml ;;
  *workflow_runs*) echo "$FAKE_LATEST" ;;
  *) echo synthetic ;;
esac
`, { mode: 0o755 });
const execute = (script, conclusion, artifacts, run = {}, extra = {}) => spawnSync('bash', ['-c', script], { env: {
  PATH: `${fakeBin}:${process.env.PATH}`, REPOSITORY: 'owner/app', GITHUB_REPOSITORY: 'owner/app', GITHUB_RUN_ID: '1', GITHUB_SHA: 'commit-b', FAKE_RUN: JSON.stringify(run), RUN_ID: '1', RUN_URL: 'synthetic', RUN_HEAD_SHA: 'synthetic',
  FAKE_CALLS: path.join(fakeBin, 'calls'), GITHUB_OUTPUT: path.join(fakeBin, 'output'), GITHUB_STEP_SUMMARY: path.join(fakeBin, 'summary'),
  BUILD_RESULT: conclusion, FAKE_CONCLUSION: conclusion, FAKE_ARTIFACTS: JSON.stringify({ artifacts }), ...extra,
}, encoding: 'utf8' });
const passes = (...args) => execute(...args).status === 0;
try {
  const complete = bundles.map(name => ({ name, expired: false, size_in_bytes: 1 }));
  const mainResult = stepScript(gate, 'Confirm Android workflow succeeded'), mainBundles = stepScript(gate, 'Verify complete bundle set from the signed workflow');
  const sameCommit = stepScript(gate, 'Confirm the run belongs to this commit of main');
  const inBuild = stepScript(android, 'Confirm the signed build and its complete bundle set');
  assert.equal(passes(mainResult, 'success', complete) && passes(mainBundles, 'success', complete), true, 'a manual re-check passes with a green build and four bundles');
  assert.equal(passes(inBuild, 'success', complete), true, 'the build passes with a green build and four bundles');
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    assert.equal(passes(mainResult, conclusion, complete), false, `manual: ${conclusion} stays red`);
    assert.equal(passes(inBuild, conclusion, complete), false, `build: ${conclusion} stays red`);
  }
  for (const name of bundles) {
    for (const [label, artifacts] of [['missing', complete.filter(item => item.name !== name)], ['expired', complete.map(item => item.name === name ? { ...item, expired: true } : item)], ['empty', complete.map(item => item.name === name ? { ...item, size_in_bytes: 0 } : item)]]) {
      assert.equal(passes(mainBundles, 'success', artifacts), false, `manual: ${label} ${name} stays red`);
      assert.equal(passes(inBuild, 'success', artifacts), false, `build: ${label} ${name} stays red`);
    }
  }
  const runOfB = { head_sha: 'commit-b', head_branch: 'main', head_repository: { full_name: 'owner/app' }, event: 'push' };
  assert.equal(passes(sameCommit, 'success', complete, runOfB), true, 'a run of the current commit of main counts');
  assert.equal(passes(sameCommit, 'success', complete, { ...runOfB, event: 'workflow_dispatch' }), true);
  for (const [label, change] of [
    ['green run of the older commit A', { head_sha: 'commit-a' }],
    ['pull request run', { event: 'pull_request', head_branch: 'feature' }],
    ['pull request run from a branch named main', { event: 'pull_request' }],
    ['run of another branch on the same commit', { head_branch: 'feature' }],
    ['run of a fork', { head_repository: { full_name: 'fork/app' } }],
    ['run whose repository was deleted', { head_repository: null }],
  ]) assert.equal(passes(sameCommit, 'success', complete, { ...runOfB, ...change }), false, `manual: ${label} proves nothing about commit B`);
  // The typed run ID is data: it is checked before any use and never becomes part of a script.
  for (const [name, source] of [['gate', gate], ['build check', android.split('\n  verify-signed-bundles:\n')[1].split(/\n  \w/)[0]]]) {
    for (const block of source.split('        run: |\n').slice(1)) assert.doesNotMatch(block.split(/\n {0,9}\S/)[0], /\$\{\{/, `${name}: no expression inside a script`);
  }
  const resolve = stepScript(gate, 'Resolve Android workflow run');
  const typed = (value, latest = '77') => {
    for (const file of ['calls', 'output', 'injected']) fs.rmSync(path.join(fakeBin, file), { force: true });
    const ok = passes(resolve, 'success', complete, {}, { MANUAL_RUN_ID: value, FAKE_LATEST: latest });
    const read = file => fs.existsSync(path.join(fakeBin, file)) ? fs.readFileSync(path.join(fakeBin, file), 'utf8') : '';
    return { ok, output: read('output'), calls: read('calls'), injected: fs.existsSync(path.join(fakeBin, 'injected')) };
  };
  assert.deepEqual(typed('123'), { ok: true, output: 'run_id=123\n', calls: '', injected: false });
  assert.equal(typed('').output, 'run_id=77\n', 'without an ID, the run of this commit is looked up');
  const mark = `touch ${path.join(fakeBin, 'injected')}`;
  for (const value of ['abc', '1 2', '-1', '1/../2', '1\nhead_sha=commit-b', `1'; ${mark}; '`, `$(${mark})`, `1;${mark}`, '`' + mark + '`']) {
    assert.deepEqual(typed(value), { ok: false, output: '', calls: '', injected: false }, 'refused before any use: ' + JSON.stringify(value));
  }
  assert.equal(typed('', 'null').ok, false);
} finally { fs.rmSync(fakeBin, { recursive: true, force: true }); }
console.log('PASS: Priority 0 evidence is part of each build, on its own commit; a manual re-check refuses runs of any other commit');
