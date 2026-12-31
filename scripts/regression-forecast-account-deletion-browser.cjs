/* Actual deletion handlers and forecast helpers in sandboxed Chromium.
 * User authentication and deletion responses come from a loopback HTTP fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const cookieName = 'crewcheck_qa_session';
const ownerA = 'Forecast-QA-A';
const ownerB = 'Forecast-QA-B';
const replacementA = ownerA+'-replacement';
const tokenKey = 'crewcheck_auth_token';
const userKey = 'crewcheck_auth_user';
const draftPrefix = 'crewcheck:financial-forecast:draft:v1:';
const ownerPrefix = owner => draftPrefix + encodeURIComponent(owner) + ':';
const markerKey = 'forecast-qa-unrelated-storage';
const cacheMarker = owner => `crewcheck_financial_calculation_cache_v1:${encodeURIComponent(owner)}:2032-01:qa`;

function extractHandler(file, matches) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handlers = [];
  function visit(node) {
    if (matches(node, ast)) handlers.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(handlers.length, 1, `exactly one deletion handler in ${file}`);
  return handlers[0];
}

async function bundleBrowserFixture() {
  const settings = extractHandler('client/src/pages/Home.tsx', node =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'deleteAccount');
  const publicPage = extractHandler('client/src/pages/InfoPage.tsx', (node, ast) =>
    ts.isArrowFunction(node) && ts.isJsxExpression(node.parent)
      && node.getText(ast).includes("fetch('/api/platform/account/delete'"));
  const result = await build({
    stdin: {
      sourcefile: 'forecast-delete-browser-fixture.ts',
      resolveDir: root,
      loader: 'ts',
      contents: `
        import { captureAuthSession, confirmDeletionOwner, DELETION_MISMATCH_TEXT, DELETION_UNAVAILABLE_TEXT, expireSession, getStoredUser, getToken, login } from './client/src/lib/authClient';
        import { expectedAccountHeader } from './client/src/lib/expectedAccount';
        import { deleteCrewCheckAccount } from './client/src/lib/platformClient';
        import { financialRateOwner, financialRateSession } from './client/src/lib/financialStatementLearning';
        import { eraseFinancialCalculationCache, FINANCIAL_CACHE_PREFIX } from './client/src/lib/financialCalculationCache';
        import { FORECAST_DRAFT_PREFIX, eraseDeletedOwnerForecastDrafts, readLatestForecastDraft, saveForecastDraft } from './client/src/lib/financialForecastDrafts';
        import { deletedAccountNotice, eraseDeletedAccountRecords, eraseOpenRoster } from './client/src/lib/deletedAccountRecords';
        import { eraseRosterArchive } from './client/src/lib/rosterArchive';
        const context = () => ({ guard: captureAuthSession(), session: financialRateSession() });
        const messages = [];
        const storageEvents = [];
        const toast = { error: value => messages.push(value), message: value => messages.push(value) };
        window.addEventListener('storage', event => storageEvents.push(event.key));
        ${settings}
        const deleteFromPublicPage = (${publicPage});
        const qa = window.forecastQA = {
          auth: () => ({ owner: getStoredUser()?.id || null, hasToken: Boolean(getToken()) }),
          login: async owner => { await login(owner.toLowerCase() + '@example.invalid', 'fixture-password'); },
          expireSession,
          save: (kind, values) => saveForecastDraft(kind, values, null, context()),
          read: kind => readLatestForecastDraft(kind, context()),
          messages, storageEvents, done: false,
        };
        const onSettings = location.pathname === '/settings';
        const button = document.getElementById('delete-account');
        button.hidden = location.pathname === '/login';
        button.textContent = onSettings ? 'Excluir conta' : 'Excluir agora no app';
        button.addEventListener('click', async () => {
          try { await (onSettings ? deleteAccount() : deleteFromPublicPage()); }
          finally { qa.done = true; }
        });
      `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

const userFor = owner => ({ id: owner, name: owner, email: owner.toLowerCase() + '@example.invalid', role: 'user' });
const tokenFor = owner => 'fixture-bearer-' + owner;
const readJson = async request => {
  let input = '';
  for await (const chunk of request) {
    input += chunk;
    assert.ok(input.length < 4096, 'loopback fixture request is small');
  }
  return JSON.parse(input);
};

async function createFixtureServer(bundle) {
  // The server's own check, in front of the fixture's deletion as in the platform.
  const { createAccountDeletionOwnerGuard } = await import('../server/account-deletion-owner.mjs');
  const sessionOwner = request => [ownerA, ownerB].find(owner => request.headers.authorization === 'Bearer ' + tokenFor(owner))
    || [ownerA, ownerB, replacementA].find(owner => request.headers.cookie?.split(/;\s*/).includes(`${cookieName}=${owner}`));
  const deletionOwner = createAccountDeletionOwnerGuard({ identityProvider: request => {
    const owner = sessionOwner(request);
    state.deletionSessions.push(owner);
    return owner ? { authenticated: true, role: 'owner', ownerId: userFor(owner===replacementA?ownerA:owner).email, publicId: userFor(owner).id } : { authenticated: false };
  } });
  let state;
  const cookie = (value, expiry = '') => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax${expiry}`;
  const send = (response, status, value, headers = {}) => {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    response.end(JSON.stringify(value));
  };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    try {
      if (request.method === 'GET' && ['/settings', '/info', '/login'].includes(url.pathname)) {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'",
          'cache-control': 'no-store',
        });
        response.end('<!doctype html><html lang="pt-BR"><title>Fixture de exclusão de conta</title><button id="delete-account" type="button"></button><script defer src="/fixture.js"></script></html>');
      } else if (request.method === 'GET' && url.pathname === '/fixture.js') {
        response.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        response.end(bundle);
      } else if (request.method === 'POST' && url.pathname === '/api/auth/login') {
        const body = await readJson(request);
        const owner = [ownerA, ownerB].find(candidate => userFor(candidate).email === body.email);
        assert.ok(owner && !state.deleted.has(owner) && body.password === 'fixture-password');
        assert.equal(request.headers.authorization, undefined, 'public login carries no prior bearer');
        send(response, 200, { ok: true, token: tokenFor(owner), user: userFor(owner) }, { 'set-cookie': cookie(owner) });
      } else if (request.method === 'GET' && url.pathname === '/api/auth/me') {
        state.identityReads += 1;
        const bearer = [ownerA, ownerB].find(owner => request.headers.authorization === 'Bearer ' + tokenFor(owner));
        const cookieOwner = [ownerA, ownerB].find(owner => request.headers.cookie?.split(/;\s*/).includes(`${cookieName}=${owner}`));
        if (['owner-unavailable', 'diverged-unavailable', 'cookie-unavailable'].includes(state.mode)) send(response, 503, { ok: false, code: 'BACKEND_UNAVAILABLE' });
        else if (state.mode === 'credential-refused') send(response, 401, { ok: false, code: 'AUTH_REQUIRED' });
        // cookie-changed: another tab signs in as B after this answer, while the dialogs name A.
        else send(response, 200, { ok: true, authenticated: true, user: userFor(bearer || cookieOwner) }, state.mode === 'cookie-changed' ? { 'set-cookie': cookie(ownerB) } : state.mode==='cookie-generation-changed' ? { 'set-cookie':cookie(replacementA) } : {});
      } else if (await deletionOwner(request, response, url)) {
        // refused before the deletion
      } else if (request.method === 'POST' && url.pathname === '/api/platform/account/delete') {
        const body = await readJson(request);
        const bearer = [ownerA, ownerB].find(owner => request.headers.authorization === 'Bearer ' + tokenFor(owner));
        const cookieOwner = [ownerA, ownerB].find(owner => request.headers.cookie?.split(/;\s*/).includes(`${cookieName}=${owner}`));
        assert.equal(body.confirmation, 'EXCLUIR');
        assert.equal(cookieOwner, ownerA, 'only fixture A may request deletion');
        assert.ok(!state.deleted.has(ownerA), 'no replay of a confirmed deletion');
        assert.equal(bearer, state.mode.startsWith('cookie-') ? undefined : ownerA);
        if (!bearer) assert.equal(request.headers.authorization, undefined);
        state.requests.push({ bearer: Boolean(bearer), cookie: Boolean(cookieOwner) });
        if (state.mode === 'unconfirmed') {
          send(response, 200, { ok: true, deleted: false });
        } else {
          state.deleted.add(ownerA);
          send(response, 200, { ok: true, deleted: true, message: 'Conta excluída.' }, { 'set-cookie': cookie('', '; Max-Age=0') });
        }
      } else {
        send(response, 404, { ok: false });
      }
    } catch (error) {
      state.errors.push(error);
      send(response, 500, { ok: false });
    }
  });
  return {
    server,
    reset(mode) {
      state = { mode, identityReads: 0, requests: [], deletionSessions: [], deleted: new Set(), errors: [] };
      return state;
    },
  };
}

const thirteenth = owner => ({ year: '2032', start: '', end: '', avos: '', amount: '', basis: 'full_year_equivalent', source: `${owner} 13 QA`, tax: '', loan: '', advance: '' });
const vacation = owner => ({ acquisitionStart: '2031-01-01', acquisitionEnd: '2031-12-31', split: false, starts: ['', ''], basis: 'monthly_average', amounts: ['', ''], source: `${owner} férias QA`, retentions: ['', ''], consigned: ['', ''], advances: ['', ''] });
const kinds = ['thirteenth', 'vacation'];

async function loginAndSeed(page, owner) {
  await page.evaluate(owner => window.forecastQA.login(owner), owner);
  for (const [kind, values] of [['thirteenth', thirteenth(owner)], ['vacation', vacation(owner)]]) {
    const result = await page.evaluate(({ kind, values }) => window.forecastQA.save(kind, values), { kind, values });
    assert.equal(result.status, 'saved');
    assert.equal(result.record.ownerId, owner);
  }
}

// The prepared handlers also erase the old-roster archive of the deleted owner; raw sources do not.
const erasesArchive = fs.readFileSync(path.join(root, 'client/src/pages/InfoPage.tsx'), 'utf8').includes('eraseRosterArchive');
const archiveName = owner => 'crewcheck-roster-archive-v1:account:' + owner.toLowerCase();
const createArchive = (page, name) => page.evaluate(name => new Promise((resolve, reject) => {
  const request = indexedDB.open(name, 1);
  request.onsuccess = () => { request.result.close(); resolve(); };
  request.onerror = () => reject(request.error);
}), name);
const archives = page => page.evaluate(async () => (await indexedDB.databases()).map(database => database.name).sort());

// Synthetic values under the real key formats of two accounts, plus keys with no owner in them.
const recordKeys = owner => {
  const id = encodeURIComponent(owner), lower = owner.toLowerCase();
  return [
    `crewcheck_financial_settings_v1:${id}:crewcheck_act_fleet`, `crewcheck_financial_month_settings_v1:${id}:2032-01`,
    `crewcheck_financial_learned_rates_v2:${id}`, `crewcheck_planned_roster_snapshot_v2:${id}`, `crewcheck_planned_roster_snapshot_v2:${id}:2032-01`,
    `crewcheck:home-layout:v1:${id}`, `crewcheck:menu-favorites:v1:${id}`, `crewcheck:notification-preferences:v1:${owner}`,
    `crewcheck_duty_choices_v1:${owner}`, `crewcheck_duty_delays_v1:${owner}`, `crewcheck:life:account:v2:${lower}:crewcheck:life:goals:v1`,
    `crewcheck:guardian:form:v2:${lower}`, `crewcheck_roster_choice_v1_${lower}`, `crewcheck_roster_choice_v1_${lower}_clear_epoch`,
    `crewcheck_local_history_v11_${lower}`, `crewcheck_active_roster_snapshot_${lower}`, `crewcheck_offline_queue_v11_${lower}`,
    `crewcheck:manual-gate:v2:${lower}`, `crewcheck_positioning_flight:${JSON.stringify([owner, 'event'])}`, `crewcheck_profile_rank:${lower}@example.invalid`,
  ];
};
const sharedKeys = ['crewcheck_iflight_push_enabled', 'crewcheck_last_geo', 'crewcheck_google_calendar_settings', 'crewcheck_salary_base_brl',
  `crewcheck_regulatory_history_snapshot_${ownerA.toLowerCase()}_crew_2032-01`, 'crewcheck_theme_mode'];
const presentKeys = (page, keys) => page.evaluate(keys => keys.filter(key => localStorage.getItem(key) === 'synthetic-record'), keys);

function inspectDrafts(page, owner) {
  return page.evaluate(prefix => Object.fromEntries(Object.keys(localStorage).sort()
    .filter(key => key.startsWith(prefix)).map(key => [key, localStorage.getItem(key)])), ownerPrefix(owner));
}

async function checkAuth(page, owner, hasToken) {
  assert.deepEqual(await page.evaluate(() => window.forecastQA.auth()), { owner, hasToken });
}

async function checkCookie(context, page, origin, expected) {
  const cookies = (await context.cookies(origin)).filter(cookie => cookie.name === cookieName);
  assert.deepEqual(cookies.map(({ value, httpOnly }) => ({ value, httpOnly })), expected ? [{ value: expected, httpOnly: true }] : []);
  assert.equal(await page.evaluate(name => document.cookie.includes(name), cookieName), false, 'the test cookie is invisible to JavaScript');
}

async function runCase(browser, origin, fixture, endpoint, mode) {
  const state = fixture.reset(mode);
  const cookieOnly = mode.startsWith('cookie-');
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const external = [];
  const errors = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  try {
    const page = await context.newPage();
    const other = await context.newPage();
    for (const tab of [page, other]) tab.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + endpoint);
    await loginAndSeed(page, ownerB);
    await loginAndSeed(page, ownerA);
    await page.evaluate(key => localStorage.setItem(key, 'unchanged'), markerKey);
    for (const owner of [ownerA, ownerB]) await createArchive(page, archiveName(owner));
    await page.evaluate(keys => { for (const key of keys) localStorage.setItem(key, 'synthetic-record'); }, [...recordKeys(ownerA), ...recordKeys(ownerB), ...sharedKeys]);
    await other.goto(origin + endpoint);
    await checkAuth(other, ownerA, true);
    assert.ok(await page.evaluate(() => isSecureContext && typeof navigator.locks?.request === 'function'), 'use native Web Locks on loopback');
    const beforeA = await inspectDrafts(other, ownerA);
    const beforeB = await inspectDrafts(other, ownerB);
    assert.equal(Object.keys(beforeA).length, 2);
    assert.equal(Object.keys(beforeB).length, 2);
    await checkCookie(context, page, origin, ownerA);
    await page.evaluate(keys => {
      for (const key of keys) localStorage.setItem(key, 'account-local-cache-fixture');
    }, [cacheMarker(ownerA), cacheMarker(ownerB)]);

    if (cookieOnly) {
      await page.evaluate(keys => {
        for (const key of keys) localStorage.setItem(key, 'unattributed-local-cache-fixture');
        window.forecastQA.expireSession();
      }, [cacheMarker(ownerA), cacheMarker(ownerB)]);
      await checkAuth(page, ownerA, false);
      await checkCookie(context, page, origin, ownerA);
      if (mode === 'cookie-diverged') await page.evaluate(({ key, user }) => localStorage.setItem(key, JSON.stringify(user)), { key: userKey, user: userFor(ownerB) });
      if (mode === 'cookie-unnamed') {
        // Nothing on this device names an account, and another tab signed in as B before the click.
        await page.evaluate(key => localStorage.removeItem(key), userKey);
        await context.addCookies([{ name: cookieName, value: ownerB, url: origin, httpOnly: true, sameSite: 'Lax' }]);
      }
    }
    if (['blocked-drafts', 'blocked-auth-and-drafts'].includes(mode)) {
      await page.evaluate(({ prefix, authKey, blockAuth }) => {
        const original = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function removeItem(key) {
          if (key.startsWith(prefix) || (blockAuth && key === authKey)) {
            throw new DOMException('Fixture storage restricted', 'SecurityError');
          }
          return original.call(this, key);
        };
      }, { prefix: ownerPrefix(ownerA), authKey: tokenKey, blockAuth: mode === 'blocked-auth-and-drafts' });
    }

    if (['diverged-session', 'diverged-unavailable'].includes(mode)) await page.evaluate(({ key, token }) => localStorage.setItem(key, token), { key: tokenKey, token: tokenFor(ownerB) });
    if (mode === 'partial-login') {
      // The identity of B cannot be stored: the login must not leave its credential beside A.
      const failed = await page.evaluate(async ({ owner, userKey }) => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(key, value) {
          if (key === userKey) throw new DOMException('Fixture storage full', 'QuotaExceededError');
          return original.call(this, key, value);
        };
        try { await window.forecastQA.login(owner); return false; } catch { return true; } finally { Storage.prototype.setItem = original; }
      }, { owner: ownerB, userKey });
      assert.equal(failed, true);
      await checkAuth(page, ownerA, false);
      assert.deepEqual(await presentKeys(page, recordKeys(ownerA)), recordKeys(ownerA));
      assert.deepEqual(state.errors, []);
      console.log(`PASS ${endpoint} ${mode}`);
      return;
    }

    const dialogs = [];
    page.on('dialog', dialog => {
      dialogs.push({ type: dialog.type(), text: dialog.message() });
      return dialog.type() === 'prompt' ? dialog.accept(mode === 'missing-confirmation' || (mode === 'cookie-unnamed' && dialog.message().includes(userFor(ownerB).email)) ? 'MANTER' : 'EXCLUIR') : dialog.accept();
    });
    await page.locator('#delete-account').click();
    if (mode === 'cookie-unnamed') {
      await page.waitForFunction(() => window.forecastQA.done);
      assert.deepEqual(dialogs.map(dialog => dialog.type), ['confirm', 'prompt']);
      for (const { text } of dialogs) assert.ok(text.includes(userFor(ownerB).email) && !text.includes(userFor(ownerA).email), 'the person sees whose account it is and can stop');
      assert.deepEqual([state.identityReads, state.requests, state.deletionSessions, state.deleted.size], [1, [], [], 0]);
      await checkCookie(context, page, origin, ownerB);
      assert.deepEqual(await presentKeys(page, recordKeys(ownerA)), recordKeys(ownerA));
      assert.deepEqual(state.errors, []);
      console.log(`PASS ${endpoint} ${mode}`);
      return;
    }
    if (['diverged-session', 'credential-refused', 'owner-unavailable', 'diverged-unavailable', 'cookie-unavailable', 'cookie-diverged', 'cookie-changed', 'cookie-generation-changed'].includes(mode)) {
      const refused = mode === 'credential-refused';
      if (refused && endpoint === '/info') await page.waitForURL(origin + '/login');
      else await page.waitForFunction(() => window.forecastQA.done);
      assert.equal(state.identityReads, 1);
      assert.deepEqual(state.deletionSessions, mode === 'cookie-changed' ? [ownerB] : mode==='cookie-generation-changed'?[replacementA]:[], 'only a session that changed after the question reaches the server');
      const asked = dialogs.filter(dialog => dialog.type !== 'alert');
      assert.equal(asked.length, ['cookie-changed','cookie-generation-changed'].includes(mode) ? 2 : 0, 'without a proven account nothing is asked');
      for (const { text } of asked) assert.ok(text.includes(userFor(ownerA).email), 'the dialogs name the account of the request');
      assert.deepEqual(state.requests, [], 'the account of the credential is not deleted either');
      assert.equal(state.deleted.size, 0);
      if (!refused || endpoint === '/settings') {
        const message = endpoint === '/info' ? dialogs.at(-1).text : await page.evaluate(() => window.forecastQA.messages.at(-1));
        assert.match(message, ['cookie-changed','cookie-generation-changed'].includes(mode) && endpoint === '/info' ? /mudou durante o pedido. Nada foi excluído/ : ['diverged-session', 'cookie-diverged', 'cookie-changed', 'cookie-generation-changed'].includes(mode) ? /não corresponde à conta exibida. Nada foi excluído/ : /confirmar de quem é este login. Nada foi excluído/);
      }
      await checkAuth(page, mode === 'cookie-diverged' ? ownerB : ownerA, !refused && !cookieOnly);
      await checkCookie(context, page, origin, mode === 'cookie-changed' ? ownerB : mode==='cookie-generation-changed'?replacementA:ownerA);
      const kept = [...recordKeys(ownerA), ...recordKeys(ownerB), ...sharedKeys];
      assert.deepEqual(await presentKeys(page, kept), kept);
      assert.deepEqual(await inspectDrafts(page, ownerA), beforeA);
      assert.deepEqual(await inspectDrafts(page, ownerB), beforeB);
      assert.deepEqual(await archives(page), [ownerA, ownerB].map(archiveName));
      assert.deepEqual(state.errors, []);
      console.log(`PASS ${endpoint} ${mode}`);
      return;
    }
    for (const { text } of dialogs.slice(0, 2)) assert.ok(text.includes(userFor(ownerA).email), 'both dialogs name the account');
    const redirects = ['success', 'blocked-drafts', 'cookie-only'].includes(mode);
    if (redirects) await page.waitForURL(origin + '/login');
    else await page.waitForFunction(() => window.forecastQA.done);
    const alertExpected = redirects || (endpoint === '/info' && mode === 'unconfirmed');
    assert.deepEqual(dialogs.map(dialog => dialog.type), alertExpected ? ['confirm', 'prompt', 'alert'] : ['confirm', 'prompt']);
    if (['blocked-drafts', 'cookie-only'].includes(mode)) assert.match(dialogs.at(-1).text, /limpeza.*pendente/);
    if (redirects) assert.match(dialogs.at(-1).text, /sem conta identificada foram mantidos/, 'never claims a complete cleanup');
    if (mode === 'unconfirmed') {
      const message = endpoint === '/info' ? dialogs.at(-1).text : await page.evaluate(() => window.forecastQA.messages.at(-1));
      assert.match(message, /Não foi possível confirmar a exclusão/);
    }

    const confirmed = redirects || mode === 'blocked-auth-and-drafts';
    assert.deepEqual(state.requests, mode === 'missing-confirmation' ? [] : [{ bearer: mode !== 'cookie-only', cookie: true }]);
    assert.equal(state.deleted.has(ownerA), confirmed);
    assert.deepEqual(state.errors, []);
    const ownerProven = mode !== 'cookie-only';
    const recordsErased = confirmed && ownerProven;
    assert.deepEqual(await presentKeys(page, recordKeys(ownerA)), recordsErased ? [] : recordKeys(ownerA), 'records of the confirmed owner');
    assert.deepEqual(await presentKeys(page, [...recordKeys(ownerB), ...sharedKeys]), [...recordKeys(ownerB), ...sharedKeys], 'another account and keys without an owner stay');
    const archiveErased = erasesArchive && confirmed && ownerProven;
    assert.deepEqual(await archives(page), (archiveErased ? [ownerB] : [ownerA, ownerB]).map(archiveName), 'only the confirmed owner loses the old-roster archive');
    await checkCookie(context, page, origin, confirmed ? null : ownerA);
    if (mode === 'blocked-auth-and-drafts') {
      // The current document must fail closed despite leftover storage. No old
      // bearer is sent after deletion, and this in-memory fence is not a reload claim.
      await checkAuth(page, ownerA, true);
      for (const kind of kinds) assert.equal(await page.evaluate(kind => window.forecastQA.read(kind).status, kind), 'stale');
      const save = await page.evaluate(values => window.forecastQA.save('thirteenth', values), { ...thirteenth(ownerA), year: '2033' });
      assert.equal(save.status, 'stale');
    }
    if (['success', 'blocked-drafts'].includes(mode)) {
      await other.waitForFunction(({ tokenKey, userKey }) =>
        [tokenKey, userKey].every(key => window.forecastQA.storageEvents.includes(key)), { tokenKey, userKey });
    }
    for (const tab of [page, other]) {
      assert.deepEqual(await inspectDrafts(tab, ownerA), mode === 'success' ? {} : beforeA);
      assert.deepEqual(await inspectDrafts(tab, ownerB), beforeB);
    }
    await other.reload();
    await checkAuth(other, redirects ? null : ownerA, !redirects);
    if (redirects) {
      for (const kind of kinds) assert.equal(await other.evaluate(kind => window.forecastQA.read(kind).status, kind), 'stale');
    }
    if (mode === 'cookie-only') {
      const values = await other.evaluate(keys => keys.map(key => localStorage.getItem(key)), [cacheMarker(ownerA), cacheMarker(ownerB)]);
      assert.deepEqual(values, ['unattributed-local-cache-fixture', 'unattributed-local-cache-fixture']);
    }
    if (mode !== 'cookie-only') {
      const values = await other.evaluate(keys => keys.map(key => localStorage.getItem(key)), [cacheMarker(ownerA), cacheMarker(ownerB)]);
      assert.deepEqual(values, [confirmed && ownerProven ? null : 'account-local-cache-fixture', 'account-local-cache-fixture']);
    }
    assert.deepEqual(await inspectDrafts(other, ownerA), mode === 'success' ? {} : beforeA);
    assert.deepEqual(await inspectDrafts(other, ownerB), beforeB);
    assert.equal(await other.evaluate(key => localStorage.getItem(key), markerKey), 'unchanged');
    await other.evaluate(owner => window.forecastQA.login(owner), ownerB);
    await checkCookie(context, other, origin, ownerB);
    for (const [kind, values] of [['thirteenth', thirteenth(ownerB)], ['vacation', vacation(ownerB)]]) {
      const record = await other.evaluate(kind => window.forecastQA.read(kind), kind);
      assert.equal(record.status, 'found');
      assert.equal(record.record.ownerId, ownerB);
      assert.deepEqual(record.record.values, values);
    }
    assert.deepEqual(external, [], 'the browser requests no external resources');
    assert.deepEqual(errors, []);
    console.log(`PASS ${endpoint} ${mode}`);
  } finally {
    await context.close();
  }
}

async function main() {
  const bundle = await bundleBrowserFixture();
  if (process.argv.includes('--build-only')) {
    console.log('PASS browser fixture bundle with the current deletion handlers; Chromium not run');
    return;
  }
  const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');
  const fixture = await createFixtureServer(bundle);
  await new Promise((resolve, reject) => {
    fixture.server.once('error', reject);
    fixture.server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${fixture.server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
      channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL || undefined,
    });
    for (const endpoint of ['/settings', '/info']) {
      for (const mode of ['missing-confirmation', 'unconfirmed', 'success', 'blocked-drafts', 'blocked-auth-and-drafts', 'diverged-session', 'owner-unavailable', 'diverged-unavailable', 'credential-refused', 'partial-login', 'cookie-unavailable', 'cookie-diverged', 'cookie-changed', 'cookie-generation-changed', 'cookie-unnamed']) {
        await runCase(browser, origin, fixture, endpoint, mode);
      }
    }
    for (const endpoint of ['/settings', '/info']) await runCase(browser, origin, fixture, endpoint, 'cookie-only');
    console.log('PASS 32 two-tab browser cases; actual client handlers and drafts, synthetic deletion API and HttpOnly cookie only');
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => fixture.server.close(resolve)); }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
