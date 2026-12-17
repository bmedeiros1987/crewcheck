import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { preparationFingerprint, prepareSourcesOnce } from './v139/preparation-cache.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-prepare-test-'));
try {
  fs.mkdirSync(path.join(root, 'server'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'server.mjs'), 'raw routing fixture');
  let calls = 0;
  const prepare = async () => { calls++; fs.writeFileSync(path.join(root, 'server.mjs'), 'prepared routing fixture'); };
  assert.equal(await prepareSourcesOnce(prepare, root), true);
  const prepared = preparationFingerprint(root);
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  assert.equal(calls, 1);
  assert.equal(preparationFingerprint(root), prepared);
  // Compilation may regenerate an artifact between npm run build and npm start.
  fs.mkdirSync(path.join(root, 'server/concierge/generated'), { recursive: true });
  fs.writeFileSync(path.join(root, 'server/concierge/generated/runtime.mjs'), 'compiled output');
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  fs.writeFileSync(path.join(root, '.tsbuildinfo'), 'TypeScript incremental compiler output');
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  fs.writeFileSync(path.join(root, 'scripts/changed-patch.mjs'), 'new patch');
  assert.equal(await prepareSourcesOnce(prepare, root), true);
  assert.equal(calls, 2);
  fs.writeFileSync(path.join(root, 'server.mjs'), 'changed security routing');
  await assert.rejects(prepareSourcesOnce(async () => { throw new Error('intentional preparation failure'); }, root), /intentional preparation failure/);
  assert.equal(fs.existsSync(path.join(root, '.crewcheck-source-preparation.json')), false);
  assert.equal(await prepareSourcesOnce(prepare, root), true);
  assert.equal(calls, 3);
  fs.writeFileSync(path.join(root, '.crewcheck-source-preparation.json'), '{broken');
  assert.equal(await prepareSourcesOnce(prepare, root), true);
  // Inputs outside the old whitelist: Render processing and required OAuth files.
  fs.writeFileSync(path.join(root, 'render.yaml'), 'AUTO_MIGRATE: false');
  const canonicalRender = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  await prepareSourcesOnce(prepare, root);
  const beforeRender = calls;
  fs.writeFileSync(path.join(root, 'render.yaml'), 'AUTO_MIGRATE: true');
  assert.equal(await prepareSourcesOnce(prepare, root), true);
  assert.equal(calls, beforeRender + 1);
  fs.writeFileSync(path.join(root, 'render.yaml'), canonicalRender);
  assert.equal(await prepareSourcesOnce(prepare, root), true, 'restoring render.yaml must invalidate a changed certificate');
  for (const file of ['docs/google-oauth-verification-kit-2026.md', 'migrations/20260719_009_google_oauth_legal_utf8.sql', 'shared/fixture.ts', 'config/fixture.json', 'new-root-input.txt']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'required input');
    assert.equal(await prepareSourcesOnce(prepare, root), true, `${file}: adding input invalidates`);
    fs.rmSync(path.join(root, file));
    assert.equal(await prepareSourcesOnce(prepare, root), true, `${file}: removing input invalidates`);
  }
  // Cold build creates OCR output after preparation. Neither its creation nor
  // later integrity-checked replacement may replay legacy source materializers.
  const beforeOcr = calls;
  fs.mkdirSync(path.join(root, 'client/public/ocr/v7'), { recursive: true });
  const model = path.join(root, 'client/public/ocr/v7/eng.traineddata.gz');
  fs.writeFileSync(model, 'generated pinned model fixture');
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  fs.writeFileSync(model, 'changed output; asset builder must revalidate it');
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  fs.rmSync(path.join(root, 'client/public/ocr'), { recursive: true });
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  assert.equal(calls, beforeOcr);
  for (const file of ['scripts/stay-screenshot-assets.mjs', 'scripts/stay-screenshot-worker.js', 'docs/stay-screenshot/ocr-assets-manifest.json', 'client/src/lib/stayScreenshotOcr.ts', 'package.json', 'package-lock.json', 'client/public/ocr-other/input.txt']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'OCR source input');
    assert.equal(await prepareSourcesOnce(prepare, root), true, `${file}: OCR source addition invalidates`);
    fs.appendFileSync(path.join(root, file), ' changed');
    assert.equal(await prepareSourcesOnce(prepare, root), true, `${file}: OCR source mutation invalidates`);
    fs.rmSync(path.join(root, file));
    assert.equal(await prepareSourcesOnce(prepare, root), true, `${file}: OCR source removal invalidates`);
  }
  // The salary test writes its receipt between preparation and a later build.
  // Only that exact regular file is output. A new input next to it must count.
  const report = path.join(root, 'artifacts/salary-operational-clock/report.json');
  fs.mkdirSync(path.dirname(report), { recursive: true });
  const beforeReport = calls;
  const withoutReport = preparationFingerprint(root);
  for (const attempt of [1, 2]) {
    fs.writeFileSync(report, JSON.stringify({ synthetic: true, attempt }));
    assert.equal(await prepareSourcesOnce(prepare, root), false, 'KM output must not replay the legacy patches');
    assert.equal(preparationFingerprint(root), withoutReport);
  }
  fs.rmSync(report);
  assert.equal(await prepareSourcesOnce(prepare, root), false);
  assert.equal(calls, beforeReport);
  for (const file of ['artifacts/salary-operational-clock/input.json', 'artifacts/other/report.json', 'scripts/regression-salary-operational-clock.mjs']) {
    const input = path.join(root, file);
    fs.mkdirSync(path.dirname(input), { recursive: true });
    fs.writeFileSync(input, 'tracked input');
    assert.equal(await prepareSourcesOnce(prepare, root), true, file);
    fs.appendFileSync(input, ' changed');
    assert.equal(await prepareSourcesOnce(prepare, root), true, file);
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(root, 'server.mjs'), report);
    assert.throws(() => preparationFingerprint(root), /cannot be a symlink/);
    fs.unlinkSync(report);
  }
  // Partial contexts neither consume a cached success nor certify partial output.
  for (const flag of ['CREWCHECK_MANUAL_SYNC_SKIP_APPLY', 'CREWCHECK_V14356_SKIP_APPLY', 'CREWCHECK_V14380_SKIP_APPLY']) {
    const beforeSkip = calls;
    await prepareSourcesOnce(prepare, root, { env: { [flag]: '1' } });
    assert.equal(calls, beforeSkip + 1, `${flag}: must not reuse complete stamp`);
    assert.equal(fs.existsSync(path.join(root, '.crewcheck-source-preparation.json')), false, `${flag}: must not certify partial output`);
    assert.equal(await prepareSourcesOnce(prepare, root, { env: {} }), true, `${flag}: removing flag requires preparation`);
    assert.equal(await prepareSourcesOnce(prepare, root, { env: {} }), false);
  }
  let finalized = 0;
  const finalize = async () => { finalized++; fs.writeFileSync(path.join(root, 'manual.html'), 'canonical final output'); };
  await prepareSourcesOnce(prepare, root, { finalize });
  assert.equal(await prepareSourcesOnce(prepare, root, { finalize }), false);
  assert.equal(finalized, 2, 'finalizer runs once on each invocation, including cache hits');
  await assert.rejects(prepareSourcesOnce(prepare, root, { finalize: async () => { throw new Error('finalization failure'); } }), /finalization failure/);
  assert.equal(fs.existsSync(path.join(root, '.crewcheck-source-preparation.json')), false);
  console.log('PASS: repeated preparation, compiled-output exclusion, source/patch invalidation, corrupt stamp, failed preparation/finalization, render/docs/migrations coverage, skip flags never cached and canonical finalization on cache hits');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
