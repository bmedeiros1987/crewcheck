#!/usr/bin/env bash
set -euo pipefail
qa_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
qa_root=$(mktemp -d)
trap 'rm -rf -- "$qa_root"' EXIT
product="$qa_root/prepared"
venv="$qa_root/venv"
mkdir "$product"
git init -q "$product"
candidate=1d045d26b16c7cee28246cb662fe7535e7178240
expected_tree=2c4d7bfbbe38b19d9ff0b83a2bc9cb0d2b84d664
# Only the explicit exact parent permitted by the existing draft workflow.
test "${CREWCHECK_QA_PRODUCT_SHA:-}" = "$candidate"
qa_checkout=$(git -C "$qa_dir" rev-parse --show-toplevel)
test "$(git -C "$qa_checkout" rev-parse "$candidate^{tree}")" = "$expected_tree"
node --input-type=module - "$qa_dir/source.json" "$candidate" "$expected_tree" <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const [file,sha,tree]=process.argv.slice(2);
const source=JSON.parse(readFileSync(file,'utf8'));
assert.deepEqual([source.sourceSha,source.baseSha,source.rawTree],[sha,sha,tree]);
JS
# The workflow fetched the immutable parent already. Read it from the local
# QA git object store; never reconstruct or apply the historical product patch.
git -C "$product" -c protocol.file.allow=always fetch --no-tags --depth=1 "$qa_checkout" "$candidate"
git -C "$product" checkout --quiet --detach "$candidate"
test "$(git -C "$product" rev-parse HEAD)" = "$candidate"
test "$(git -C "$product" rev-parse 'HEAD^{tree}')" = "$expected_tree"
test -z "$(git -C "$product" status --porcelain)"
printf 'Exact direct product %s tree %s (no historical patch)\n' "$candidate" "$expected_tree"
cp "$qa_dir"/{browser-client.py,qa-drafts.ts,run-browser-qa.mjs,source.json,prepared-sha256.txt} "$qa_root/"

python3 -m venv "$venv"
"$venv/bin/python3" -m pip --disable-pip-version-check --no-input install playwright==1.62.0
qa_path="$venv/bin:$PATH"
mkdir "$qa_root/chrome-config" "$qa_root/chrome-cache"
browser_env=(env -i PATH="$qa_path" XDG_CONFIG_HOME="$qa_root/chrome-config" XDG_CACHE_HOME="$qa_root/chrome-cache")
"${browser_env[@]}" "$venv/bin/python3" "$qa_root/browser-client.py" --preflight
(
  cd "$product"
  env -i PATH="$qa_path" npm ci --no-audit --no-fund
  env -i PATH="$qa_path" node scripts/v139/apply.mjs
)
node --input-type=module - "$product" "$qa_dir/prepared-sha256.txt" <<'JS'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const [product, manifest] = process.argv.slice(2);
for (const line of readFileSync(manifest,'utf8').trim().split('\n')) {
  const [hash, file] = line.split('  ');
  const actual = createHash('sha256').update(readFileSync(join(product,file))).digest('hex');
  assert.equal(actual,hash,file);
}
console.log('Prepared backend matches the exact release candidate fingerprints');
JS
(
  cd "$product"
  env -i PATH="$qa_path" SOURCE_VERSION="$candidate" node ./node_modules/vite/bin/vite.js build --outDir "$qa_root/dist"
)
ln -s "$qa_root/dist" "$product/dist"
docker pull mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902
test "$(docker image inspect mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902 --format '{{.Id}}')" = sha256:0f1a0ccadda3a1734d1db557e203ec58621d56fa248525016e85fe4f631311ec
failed=0
for entry in settings public; do
  printf 'Testing deletion entry %s\n' "$entry"
  "${browser_env[@]}" node --experimental-test-module-mocks "$qa_root/run-browser-qa.mjs" "$entry" || failed=1
done
printf 'Testing allowance payment rules and isolated browser flows\n'
(
  cd "$product"
  rule_failed=0
  for script in regression-next-financial-payment.mjs regression-financial-day-coverage.mjs \
                regression-financial-forecast-drafts.cjs regression-profile-locks.mjs; do
    env -i PATH="$qa_path" node "scripts/$script" || rule_failed=1
  done
  exit "$rule_failed"
) || failed=1
env -i PATH="$qa_path" npm install --prefix "$qa_root/allowance-test" --ignore-scripts --no-audit --no-fund playwright@1.55.0
"${browser_env[@]}" CREWCHECK_QA_ROOT="$product" CREWCHECK_QA_SHA="$candidate" \
  MENU_PLAYWRIGHT_PACKAGE="$qa_root/allowance-test/package.json" PLAYWRIGHT_CHROMIUM_CHANNEL=chrome \
  TZ=America/Sao_Paulo node "$product/scripts/regression-allowance-cycle-browser.cjs" || failed=1
printf 'Testing exact product cache regression without historical VM fixture overlay\n'
(cd "$product" && env -i PATH="$qa_path" node scripts/regression-financial-calculation-cache.mjs) || failed=1
# Keep the candidate pinned and all prepared file hashes checked before testing.
test "$(git -C "$product" rev-parse HEAD)" = "$candidate"
exit "$failed"
