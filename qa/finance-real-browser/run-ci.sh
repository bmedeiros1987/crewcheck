#!/usr/bin/env bash
# No remote fetch of the product. The only connected bootstrap mode is --ci,
# limited to a reviewed, single-purpose ref on a public standard runner.
set -euo pipefail
umask 077
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$here/../.."
mode=${1:---preflight}
case "$mode" in --preflight|--prepare-only|--run|--ci) ;; *) exit 64;; esac
candidate=4ba8635f7c314075395d9f5af8e9aae960cd557e
raw=5792c2d58ffc0e1ab887693075906587cb0368ff
writer_qa=3d2c2a0e39f7c365ff905971cd4010d6acebde23
writer_product=68b12448a39f4706dcf4e812f72f294cd8c0d418
writer_tree=74da4d7129f55acc27c39580bbdaed90edf54886
previous=3083f0373d40312359fc58983d3c5c02763c10a5
prior=3006d8b70cdf111d85ceda9099e448fb479939d2
prior_tree=01ff16ab68025f3193e0b5408396157b8e50e472
base=53f4fceef90eeeeaf99f8a8097b8829ec86d5b6d
image=sha256:0f1a0ccadda3a1734d1db557e203ec58621d56fa248525016e85fe4f631311ec
repo_digest=mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902
test "$(git rev-parse "$candidate^")" = "$writer_qa"
test "$(git rev-parse "$writer_qa^")" = "$writer_product"
test "$(git rev-parse "$writer_product^")" = "$previous"
test "$(git rev-parse "$previous^")" = "$prior"
test "$(git rev-parse "$prior^{tree}")" = "$prior_tree"
test "$(git rev-parse "$prior^")" = "$base"
test "$(git rev-parse "$base^{tree}")" = 582f3148e5e77ffac1a17f005c938022adddcfe5
git diff --quiet "$base" "$prior" -- .github/workflows
git diff --quiet "$previous" "$writer_product" -- .github/workflows
diff -u <(printf '%s\n' scripts/regression-roster-json-roundtrip.mjs scripts/regression-v14-3-76-telegram-platform-roster-sync.mjs scripts/v14376/apply.mjs server/platform.mjs) \
  <(git diff --name-only "$previous" "$writer_product" | LC_ALL=C sort)
git diff --quiet "$writer_qa" "$candidate" -- .github/workflows qa
diff -u <(cat <<'FILES'
client/src/components/finance/FinancialHistoryExplorer.tsx
client/src/lib/databaseClient.ts
client/src/lib/financialHistoryPeriods.ts
client/src/lib/rosterStartup.ts
client/src/pages/Home.tsx
scripts/p0-530-adjacent-month-retention/apply.mjs
scripts/p0-active-roster-server/apply.mjs
scripts/regression-financial-day-coverage.mjs
scripts/regression-roster-revision-integrity.mjs
scripts/regression-roster-startup-state.mjs
scripts/regression-salary-km-boundaries.mjs
scripts/regression-saved-roster-retry-session.mjs
scripts/roster-startup/account-reconciliation.mjs
scripts/roster-startup/home-continuity.mjs
scripts/roster-startup/list-session.mjs
server/platform.mjs
server/v139/auth.mjs
FILES
) <(git diff --name-only "$writer_qa" "$candidate" | LC_ALL=C sort)
node -e 'const s=require(process.argv[1]);require("node:assert/strict").deepEqual([s.sourceSha,s.rawTree,s.base,s.priorQa,s.priorProduct,s.priorTree,s.writerProduct,s.writerTree,s.writerQa],process.argv.slice(2))' "$here/source.json" "$candidate" "$raw" "$base" "$previous" "$prior" "$prior_tree" "$writer_product" "$writer_tree" "$writer_qa"
printf 'Frozen product commit %s tree %s\n' "$candidate" "$raw"
if [[ $mode == --ci ]]; then
  [[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REPOSITORY:-} == bmedeiros1987/crewcheck ]]
  [[ ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_REF:-} == refs/heads/qa/finance-acceptance-01ff16ab ]]
  [[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux && ${RUNNER_ARCH:-} == X64 ]]
  test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
  test "$(git rev-list --parents -1 HEAD)" = "$GITHUB_SHA $candidate"
  test -z "$(git status --porcelain)"
  diff -u <(printf '%s\n' .github/workflows/qa-finance-acceptance.yml qa/finance-real-browser/{README.md,prepared-sha256.txt,run-browser-qa.mjs,run-ci.sh,source.json} | LC_ALL=C sort) \
    <(git diff --name-only "$candidate" HEAD | LC_ALL=C sort)
fi
dir=$(mktemp -d /tmp/cc-fin.XXXXXXXX)
trap 'rm -rf -- "$dir"' EXIT
mkdir "$dir"/{home,config,cache}
# Exclude the already committed QA files from both product archives.
# A temporary index leaves the checkout and its index untouched.
product_tree() (
  export GIT_INDEX_FILE="$dir/index-$1"
  git read-tree "$1"
  git ls-files qa/finance-real-browser .github/workflows/qa-finance-acceptance.yml | git update-index --force-remove --stdin
  git write-tree
)
test "$(product_tree "$previous")" = "$prior_tree"
test "$(product_tree "$writer_product")" = "$writer_tree"
test "$(product_tree "$writer_qa")" = "$writer_tree"
test "$(product_tree "$candidate")" = "$raw"
if [[ $mode == --ci ]]; then
  test "$(product_tree HEAD)" = "$raw"
fi
git diff --quiet "$base" "$raw" -- .github/workflows
git show "$prior:server/platform.mjs" > "$dir/prior-platform.mjs"
product="$dir/prepared"
clean=(env -i PATH="$PATH" HOME="$dir/home" XDG_CONFIG_HOME="$dir/config" XDG_CACHE_HOME="$dir/cache" TZ=America/Sao_Paulo)
docker_local=("${clean[@]}" docker --host unix:///var/run/docker.sock)
if [[ $mode == --ci ]]; then
  "${clean[@]}" python3 -m venv "$dir/venv"
  "${clean[@]}" "$dir/venv/bin/python3" -m pip --disable-pip-version-check --no-input install playwright==1.62.0
  clean+=("PATH=$dir/venv/bin:$PATH")
fi
if [[ $mode != --prepare-only ]]; then
  unavailable=0
  if [[ ! -x /opt/google/chrome/chrome ]]; then
    echo 'BLOCKED: missing /opt/google/chrome/chrome (Playwright stable channel)' >&2
    unavailable=1
  fi
  if ! "${clean[@]}" python3 -c 'from importlib.metadata import version; assert version("playwright")=="1.62.0"'; then
    echo 'BLOCKED: missing Playwright Python 1.62.0' >&2
    unavailable=1
  fi
  if [[ $mode == --ci && $unavailable == 0 ]]; then
    "${docker_local[@]}" pull "$repo_digest"
    test "$("${docker_local[@]}" image inspect "$repo_digest" --format '{{.Id}}')" = "$image"
  fi
  if ! "${docker_local[@]}" image inspect "$image" >/dev/null 2>&1; then
    echo "BLOCKED: pinned local MySQL image unavailable ($image)" >&2
    unavailable=1
  fi
  if ((unavailable)); then exit 78; fi
  "${clean[@]}" python3 "$here/browser-client.py" --preflight
  if [[ $mode == --preflight ]]; then exit 0; fi
fi
mkdir "$product"
git archive "$raw" | tar -xf - -C "$product"
cp "$here"/{source.json,run-browser-qa.mjs,browser-client.py,prepared-sha256.txt} "$dir/"
cd "$product"
if [[ $mode == --ci ]]; then
  "${clean[@]}" npm ci --ignore-scripts --no-audit --no-fund
else
  deps=${QA_PREPARED_DEPS:?Use existing node_modules from this exact lockfile}
  [[ "$deps" == /*/node_modules && -d "$deps" ]]
  cp -a "$deps" node_modules
fi
# Canonical preparation renames the root package. Compare each installed
# dependency, not the mutable name and version of the root project.
"${clean[@]}" node --input-type=module <<'NODE'
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read = f=>JSON.parse(readFileSync(f)).packages;
const lock=read('package-lock.json'), local=read('node_modules/.package-lock.json');
for(const [name,pkg] of Object.entries(local)){
  assert(pkg.integrity && pkg.integrity===lock[name]?.integrity && pkg.version===lock[name]?.version, name);
}
for(const [name,pkg] of Object.entries(lock))if(name&&!pkg.optional)assert(local[name],name);
console.log('Dependency lock entries match:', Object.keys(local).length);
NODE
"${clean[@]}" node scripts/v139/apply.mjs
sha256sum --quiet -c "$here/prepared-sha256.txt"
echo 'Prepared source fingerprints matched'
"${clean[@]}" node scripts/regression-roster-json-roundtrip.mjs
"${clean[@]}" node scripts/regression-roster-revision-integrity.mjs
"${clean[@]}" node scripts/regression-salary-km-boundaries.mjs
cp "$here/fixtures.mjs" ./qa-fixtures.mjs
"${clean[@]}" node qa-fixtures.mjs
rm qa-fixtures.mjs
"${clean[@]}" SOURCE_VERSION="$candidate" node node_modules/vite/bin/vite.js build --outDir "$dir/dist"
ln -s "$dir/dist" dist
grep -qF "$candidate" "$dir"/dist/assets/*.js
sha256sum --quiet -c "$here/prepared-sha256.txt"
"${clean[@]}" node --experimental-test-module-mocks "$dir/run-browser-qa.mjs" --check-code
if [[ $mode == --prepare-only ]]; then
  echo 'PREPARED ONLY: verified build and PDF parser, no browser or database acceptance'
  exit 0
fi
"${clean[@]}" node --experimental-test-module-mocks "$dir/run-browser-qa.mjs" --run
