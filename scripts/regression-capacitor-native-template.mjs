import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const rootRequire = createRequire(path.join(repo, 'package.json'));
const platformLock = JSON.parse(await readFile(path.join(repo, 'package-lock.json'), 'utf8')).packages;
const cliManifest = rootRequire.resolve('@capacitor/cli/package.json');
const cliRequire = createRequire(cliManifest);
const cli = path.join(path.dirname(cliManifest), 'bin', 'capacitor');
const selectedTar = JSON.parse(await readFile(cliRequire.resolve('tar/package.json'), 'utf8'));
assert.equal(selectedTar.version, platformLock['node_modules/tar'].version);

// Exercise the actual CLI from npm ci (including its locked tar override).
// Android's framework package is absent from CrewCheck's production wrapper;
// install only pinned official fixture packages in a disposable directory.
const fixture = await mkdtemp(path.join(os.tmpdir(), 'crewcheck-capacitor-template-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (executable, args) => execFileSync(executable, args, {
  cwd: fixture, stdio: 'inherit', timeout: 120_000,
  env: { ...process.env, CI: 'true' },
});
const page = version => '<!doctype html><html><head><title>Synthetic</title></head><body>fixture-' + version + '</body></html>';
try {
  const coreVersion = platformLock['node_modules/@capacitor/core'].version;
  const iosVersion = platformLock['node_modules/@capacitor/ios'].version;
  await writeFile(path.join(fixture, 'package.json'), JSON.stringify({
    name: 'crewcheck-capacitor-template-fixture', version: '1.0.0', private: true,
    dependencies: { '@capacitor/core': coreVersion, '@capacitor/android': coreVersion, '@capacitor/ios': iosVersion },
  }));
  await writeFile(path.join(fixture, 'capacitor.config.json'), JSON.stringify({
    appId: 'com.crewcheck.synthetic', appName: 'Synthetic CrewCheck', webDir: 'www',
  }));
  await mkdir(path.join(fixture, 'www'));
  const source = path.join(fixture, 'www/index.html');
  await writeFile(source, page('first'));
  run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund']);
  run(process.execPath, [cli, 'add', 'android']);
  run(process.execPath, [cli, 'add', 'ios']);
  const android = 'android/app/src/main/assets/public/index.html';
  const ios = 'ios/App/App/public/index.html';
  for (const file of [android, ios]) assert.equal(await readFile(path.join(fixture, file), 'utf8'), page('first'));
  assert.match(await readFile(path.join(fixture, 'android/app/src/main/java/com/crewcheck/synthetic/MainActivity.java'), 'utf8'), /package com\.crewcheck\.synthetic;/);
  assert.match(await readFile(path.join(fixture, 'ios/App/Podfile'), 'utf8'), /capacitor_pods/);
  await writeFile(source, page('updated'));
  run(process.execPath, [cli, 'sync', 'android']);
  run(process.execPath, [cli, 'sync', 'ios']);
  for (const file of [android, ios]) assert.equal(await readFile(path.join(fixture, file), 'utf8'), page('updated'));
  console.log('PASS actual Capacitor native template add/sync (Android + default iOS), tar ' + selectedTar.version + ', Node ' + process.version);
} finally {
  // mkdtemp-owned fixture only, not the project's existing native wrappers.
  await rm(fixture, { recursive: true, force: true });
}
