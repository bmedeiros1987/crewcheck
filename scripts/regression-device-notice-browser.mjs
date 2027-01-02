import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
// Navegador real, service worker real de avisos e dados fictícios. Nenhum envio externo.
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url);
const { chromium } = require('playwright');
const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import './client/src/lib/crewcheckPremiumRuntime';import{publishCrewCheckNotice,setCrewCheckDeviceNotificationsEnabled}from'./client/src/components/pulse/pulseRuntime';import{DeviceNotificationReadiness}from'./client/src/components/notifications/DeviceNotificationReadiness';window.publish=publishCrewCheckNotice;window.setDevice=setCrewCheckDeviceNotificationsEnabled;createRoot(document.getElementById('root')).render(<DeviceNotificationReadiness/>);`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'alias', setup(b) { b.onResolve({ filter: /\.css$/ }, () => ({ path: 'css', namespace: 'style' })); b.onLoad({ filter: /.*/, namespace: 'style' }, () => ({ contents: '', loader: 'js' })); b.onResolve({ filter: /^@\// }, ({ path: p }) => ({ path: path.resolve('client/src', p.slice(2) + '.ts') })); } }] });
const files = { '/fixture.js': ['text/javascript', bundle.outputFiles[0].text], '/sw.js': ['text/javascript', fs.readFileSync('client/public/crewcheck-push-offline.js', 'utf8') + "\nself.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));"] };
// Prova da conta: o servidor responde pelo token, nunca pelo usuário salvo no navegador.
const accounts = { 'synthetic-A': 'owner-aaaa', 'synthetic-B': 'owner-bbbb' };
let online = true, reads = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/api/auth/me') {
    reads++;
    const id = accounts[(req.headers.authorization || '').replace('Bearer ', '')];
    res.setHeader('content-type', 'application/json');
    if (!online) { res.statusCode = 503; return res.end('{"ok":false}'); }
    if (id === '') return res.end(JSON.stringify({ ok: true, authenticated: true, user: { email: 'mail@example.invalid' }, stayAlarmLease: { serverNow: Date.now(), sessionExpiresAt: Date.now() + 600_000 } }));
    if (!id) { res.statusCode = 401; return res.end('{"ok":false}'); }
    return res.end(JSON.stringify({ ok: true, authenticated: true, user: { id, email: id + '@example.invalid' }, stayAlarmLease: { serverNow: Date.now(), sessionExpiresAt: Date.now() + 600_000 } }));
  }
  const [type, body] = files[req.url] || ['text/html', '<div id="root"></div><script src="/fixture.js"></script>']; res.setHeader('content-type', type); res.end(body); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
// O headless shell não guarda notificações; o Chromium completo guarda.
const browser = await chromium.launch({ args: ['--no-sandbox'], ...process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : { channel: 'chromium' } });
const seed = () => { if (!localStorage.getItem('crewcheck_auth_token')) { localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-aaaa', email: 'owner-aaaa@example.invalid' })); } };
const notice = { id: 'n1', title: 'Portão alterado', detail: 'LA0000 · fictício', systemNotification: 'always', notificationCooldownMs: 0 };
try {
  // 1. Instalação limpa do Android: permissão concedida, chave do CrewCheck ainda desligada.
  const android = await browser.newContext({ serviceWorkers: 'block' });
  await android.route('**/*', route => [origin + '/', origin + '/fixture.js'].includes(route.request().url()) ? route.continue() : route.abort());
  await android.addInitScript(seed);
  await android.addInitScript(() => {
    window.sent = []; window.settings = 0; window.media = 0; window.fallbacks = 0;
    window.Audio = class { constructor() { window.media++; } };
    window.Notification = class { static permission = 'granted'; constructor() { window.fallbacks++; } };
    localStorage.setItem('crewcheck_notification_sound_v1', 'a320-interphone');
    localStorage.setItem('crewcheck:notification-preferences:v1:owner-aaaa', JSON.stringify({ ownerId: 'owner-aaaa', preferences: { settings: { crewcheck_pulse_enabled: true } } }));
    window.CrewCheckNative = {
      permissionStatus: () => JSON.stringify({ notifications: true, notificationAppEnabled: true, notificationChannelEnabled: true, notificationChannelSoundEnabled: !window.muted }),
      openNotificationChannelSettings: () => { window.settings++; return !window.rejectSettings; },
      notify: title => { window.sent.push(title); return true; },
    };
  });
  const app = await android.newPage(); await app.goto(origin);
  assert.equal(await app.evaluate(n => window.publish(n).notification, notice), false, 'permissão do Android sozinha não liga os avisos');
  await app.getByText('os avisos do CrewCheck estão desligados aqui', { exact: false }).waitFor();
  // A manual test is intentionally subject to the CrewCheck opt-in too.
  assert.equal(await app.getByRole('button', { name: 'Testar agora' }).count(), 0, 'sem opt-in local não oferecer teste');
  assert.deepEqual(await app.evaluate(() => window.sent), [], 'sem opt-in local nenhum aviso');
  const settings = app.getByRole('button', { name: 'Configurar canal no Android' });
  assert.equal(await settings.count(), 1);
  await settings.evaluate(button => button.click());
  assert.equal(await app.evaluate(() => window.settings), 0, 'renderização e cliques sintéticos não abrem ajustes');
  await settings.click();
  assert.deepEqual(await app.evaluate(() => [window.settings, window.sent, localStorage.getItem('crewcheck_device_notifications')]), [1, [], null]);
  await app.evaluate(() => { window.rejectSettings = true; window.muted = true; dispatchEvent(new Event('focus')); });
  await app.getByText('Canal sem som no Android.').waitFor();
  await settings.click();
  await app.getByText('Configurações do Android → CrewCheck → Notificações.').waitFor();
  assert.equal(await app.evaluate(() => window.settings), 2, 'só abre por gesto');
  await app.getByRole('button', { name: 'Ligar avisos neste aparelho' }).click();
  await app.getByRole('button', { name: 'Testar agora' }).click();
  await app.getByText('Teste pedido ao aparelho.', { exact: false }).waitFor();
  assert.equal(await app.getByRole('button', { name: 'Ligar avisos neste aparelho' }).count(), 0);
  assert.deepEqual(await app.evaluate(n => window.publish(n), notice), { pulse: true, notification: true });
  assert.deepEqual(await app.evaluate(() => window.sent), ['CrewCheck · teste', 'Portão alterado']);
  assert.deepEqual(await app.evaluate(() => [window.media, window.fallbacks]), [0, 0], 'canal silencioso conserva o aviso visual sem som extra');
  // A partial native bridge is not a browser, even if a browser Notification
  // constructor exists. Use a fake sink to prove refusal without real delivery.
  await app.evaluate(() => {
    window.browserFallbacks = [];
    window.Notification = class { static permission = 'granted'; constructor(title) { window.browserFallbacks.push(title); } close() {} };
    window.CrewCheckNative = { permissionStatus: () => JSON.stringify({ notifications: true, notificationAppEnabled: true, notificationChannelEnabled: true }) };
    dispatchEvent(new Event('crewcheck:native-ready'));
  });
  await settings.waitFor({ state: 'detached' });
  await app.getByRole('button', { name: 'Testar agora' }).click();
  await app.getByText('O aparelho não aceitou o teste.', { exact: false }).waitFor();
  assert.deepEqual(await app.evaluate(() => window.browserFallbacks), [], 'ponte incompleta não cai no navegador');
  await android.close();
  if (process.argv.includes('--android-only')) console.log('PASS Android simulado: canal por gesto, silêncio, opt-in, Testar agora e recusa sem alternativa no navegador.');
  else await checkBrowserNotices();
} finally { await browser.close(); server.close(); }

async function checkBrowserNotices() {
  // 2. Navegador de celular: new Notification lança TypeError, como no Chrome do Android.
  const mobile = await browser.newContext({ permissions: ['notifications'], userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile' });
  await mobile.addInitScript(seed);
  await mobile.addInitScript(() => { localStorage.setItem('crewcheck_device_notifications', '1'); const Real = window.Notification; function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); Mobile.requestPermission = Real.requestPermission.bind(Real); window.Notification = Mobile; });
  const pwa = await mobile.newPage(); await pwa.goto(origin);
  assert.equal(await pwa.evaluate(() => window.CrewCheckPremium.notify('sem worker', '')), false, 'sem service worker não pode declarar sucesso');
  await pwa.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; });
  // A leitura entra na mesma fila do app: no Chrome, ler durante uma exibição apaga o registro do aviso.
  const shown = () => pwa.evaluate(() => navigator.locks.request('crewcheck-local:fila', async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title)));
  const until = async (check, label) => { for (let i = 0; i < 50; i++) { if (check(await shown())) return; await pwa.waitForTimeout(50); } assert.fail(label + ': ' + JSON.stringify(await shown())); };
  assert.equal(await pwa.evaluate(n => window.publish(n).notification, notice), true);
  await until(list => list.includes('Portão alterado'), 'aviso exibido pelo service worker');
  // Nada do conteúdo ou da conta fica na tag ou nos dados guardados pelo navegador.
  const stored = await pwa.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => JSON.stringify([n.tag, n.data])).join());
  assert.doesNotMatch(stored, /LA0000|Port|owner-|synthetic/);
  const login = (page, token, id) => page.evaluate(([token, id]) => { window.dispatchEvent(new Event('crewcheck:auth-will-change')); localStorage.setItem('crewcheck_auth_token', token); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, email: id + '@example.invalid' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); }, [token, id]);
  const notify = title => pwa.evaluate(title => window.CrewCheckPremium.notify(title, ''), title);
  // 3. Mesma conta, mesmo token, novo login: a sessão anterior não sobra. Outros módulos ficam.
  await pwa.evaluate(async () => (await navigator.serviceWorker.ready).showNotification('de outro módulo', { tag: 'outro' }));
  await login(pwa, 'synthetic-A', 'owner-aaaa');
  await until(list => !list.includes('Portão alterado') && list.includes('de outro módulo'), 'relogin da mesma conta');
  // 4. showNotification lento: A→B termina depois de B avisar. Só o de A fecha.
  await pwa.evaluate(async () => { const reg = await navigator.serviceWorker.ready, real = reg.showNotification.bind(reg); window.realShow = real; reg.showNotification = async (...args) => { if (args[0].startsWith('Lento')) await new Promise(r => { window.release = r; }); if (args[0].startsWith('Recusado')) throw new Error('synthetic'); return real(...args); }; });
  await notify('Lento de A'); await pwa.waitForFunction(() => window.release);
  await login(pwa, 'synthetic-B', 'owner-bbbb');
  await notify('Aviso de B'); await pwa.waitForTimeout(300);
  await pwa.evaluate(() => window.release());
  await pwa.waitForTimeout(400);
  await until(list => !list.includes('Lento de A') && list.includes('Aviso de B'), 'só o atrasado de A fecha');
  // 5. Recusa do navegador não gera erro solto nem apaga o aviso atual.
  const errors = []; pwa.on('pageerror', error => errors.push(error.message));
  await notify('Recusado de B'); await pwa.waitForTimeout(100);
  assert.deepEqual(errors, []); assert((await shown()).includes('Aviso de B'));
  // 6. A→B→A com o mesmo token enquanto o primeiro A ainda está pendente.
  await login(pwa, 'synthetic-A', 'owner-aaaa');
  await pwa.evaluate(() => { window.release = null; }); await notify('Lento de A1'); await pwa.waitForFunction(() => window.release);
  await login(pwa, 'synthetic-B', 'owner-bbbb'); await login(pwa, 'synthetic-A', 'owner-aaaa');
  await notify('Aviso de A2'); await pwa.evaluate(() => window.release()); await pwa.waitForTimeout(400);
  await until(list => !list.includes('Lento de A1') && !list.includes('Aviso de B') && list.includes('Aviso de A2'), 'A→B→A');
  // 7. Sem prova de sessão na abertura, a sobra fecha mesmo para a mesma conta.
  await pwa.reload();
  await until(list => !list.includes('Aviso de A2') && list.includes('de outro módulo'), 'sobra fechada na abertura');
  // 8. Sem sessão, nada é exibido.
  assert.equal(await pwa.evaluate(() => { localStorage.removeItem('crewcheck_auth_token'); return window.CrewCheckPremium.notify('sem sessão', ''); }), false);
  await mobile.close();
  // 9. Computador: o aviso não passa pelo service worker e só fecha pela referência.
  const computer = await browser.newContext();
  await computer.addInitScript(seed);
  await computer.addInitScript(() => { window.made = []; window.Notification = class { static permission = 'granted'; constructor(title, options) { this.title = title; this.tag = options.tag; this.closed = false; window.made.push(this); } close() { this.closed = true; } }; });
  const desk = await computer.newPage(); await desk.goto(origin);
  const open = () => desk.evaluate(() => window.made.filter(n => !n.closed).map(n => n.title));
  const say = async title => { await desk.evaluate(title => window.CrewCheckPremium.notify(title, 'LA0000'), title); await desk.waitForFunction(title => window.made.some(n => n.title === title), title); };
  await say('A1'); assert.deepEqual(await open(), ['A1']);
  assert.doesNotMatch(await desk.evaluate(() => window.made[0].tag), /A1|LA0000|owner/);
  await login(desk, 'synthetic-A', 'owner-aaaa'); assert.deepEqual(await open(), [], 'relogin da mesma conta');
  await say('A2'); await login(desk, 'synthetic-B', 'owner-bbbb'); await say('B1'); assert.deepEqual(await open(), ['B1']);
  await desk.evaluate(() => window.dispatchEvent(new Event('crewcheck:auth-expired'))); assert.deepEqual(await open(), []);
  await say('B2'); await desk.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_auth_token' }))); assert.deepEqual(await open(), []);
  await computer.close();
  // 10. Duas abas da mesma sessão: abrir ou limpar uma não fecha o aviso vivo da outra.
  const tabs = await browser.newContext({ permissions: ['notifications'] });
  await tabs.addInitScript(seed);
  await tabs.addInitScript(() => { function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); window.Notification = Mobile; });
  const one = await tabs.newPage(); await one.goto(origin);
  await one.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; });
  const list = () => one.evaluate(() => navigator.locks.request('crewcheck-local:fila', async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title).sort()));
  const wait = async (expected, label) => { let now; for (let i = 0; i < 60; i++) { now = await list(); if (JSON.stringify(now) === JSON.stringify(expected)) return; await one.waitForTimeout(50); } assert.deepEqual(now, expected, label); };
  const from = (page, title) => page.evaluate(title => window.CrewCheckPremium.notify(title, ''), title);
  await from(one, 'aba 1'); await wait(['aba 1'], 'aba 1');
  const two = await tabs.newPage(); await two.goto(origin); await two.waitForTimeout(300);
  await wait(['aba 1'], 'abrir a aba 2 preserva o aviso vivo da aba 1');
  await from(two, 'aba 2'); await wait(['aba 1', 'aba 2'], 'duas abas');
  await two.reload(); await two.waitForTimeout(300);
  await wait(['aba 1'], 'recarregar a aba 2 fecha só a sobra dela');
  // A→B na aba 2, com limpezas simultâneas nas duas: A some das duas e B fica.
  await from(two, 'aba 2 de A'); await wait(['aba 1', 'aba 2 de A'], 'A nas duas');
  await one.evaluate(() => { window.told = new Promise(r => window.addEventListener('storage', e => { if (e.key === 'crewcheck_auth_user') r(); })); });
  await login(two, 'synthetic-B', 'owner-bbbb'); await one.evaluate(() => window.told);
  await Promise.all([from(one, 'B na aba 1'), from(two, 'B na aba 2')]);
  await wait(['B na aba 1', 'B na aba 2'], 'limpeza concorrente na troca A→B');
  await one.waitForTimeout(300); await wait(['B na aba 1', 'B na aba 2'], 'B continua');
  // Outra aba só atualiza o perfil da mesma conta: nada se perde, nem o aviso exibido nem o que espera a prova.
  const profile = name => two.evaluate(name => localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-bbbb', email: 'owner-bbbb@example.invalid', name })), name);
  await profile('perfil 1'); await one.waitForTimeout(100); await Promise.all([from(one, 'B depois do perfil'), profile('perfil 2')]);
  await wait(['B depois do perfil', 'B na aba 1', 'B na aba 2'], 'perfil atualizado em outra aba');
  // Aba 1 não recebe o aviso da troca: quem trocou fecha o aviso antigo dela mesmo assim.
  await from(one, 'B na aba 1');
  await one.evaluate(() => { const real = navigator.serviceWorker.getRegistration; window.blocked = real; navigator.serviceWorker.getRegistration = () => new Promise(() => {}); });
  await login(two, 'synthetic-A', 'owner-aaaa');
  await wait([], 'troca fecha os avisos anteriores sem ajuda da aba 1');
  await tabs.close();
  // 10b. Exibição presa por mais de 1 s: a limpeza da outra aba espera a vez; nada lê os avisos no meio.
  const slow = await browser.newContext({ permissions: ['notifications'] });
  await slow.addInitScript(seed);
  await slow.addInitScript(() => {
    function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); window.Notification = Mobile;
    const proto = ServiceWorkerRegistration.prototype, show = proto.showNotification, read = proto.getNotifications;
    window.shows = []; window.readsNow = 0;
    proto.showNotification = async function (...args) { window.shows.push(args[0]); if (args[0].startsWith('Preso')) await new Promise(r => { window.release = r; }); return show.apply(this, args); };
    proto.getNotifications = function (...args) { window.readsNow++; return read.apply(this, args); };
  });
  const left = await slow.newPage(); await left.goto(origin);
  await left.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; });
  const right = await slow.newPage(); await right.goto(origin); await right.waitForTimeout(300);
  const titles = () => left.evaluate(() => navigator.locks.request('crewcheck-local:fila', async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title).sort()));
  const settle = async (expected, label) => { let now; for (let i = 0; i < 60; i++) { now = await titles(); if (JSON.stringify(now) === JSON.stringify(expected)) return; await left.waitForTimeout(50); } assert.deepEqual(now, expected, label); };
  await from(left, 'Preso de A'); await left.waitForFunction(() => window.release);
  await Promise.all([left, right].map(page => page.evaluate(() => { window.readsNow = 0; })));
  await login(right, 'synthetic-B', 'owner-bbbb'); await from(right, 'B espera a vez'); await right.waitForTimeout(1600);
  assert.deepEqual(await Promise.all([left, right].map(page => page.evaluate(() => window.readsNow))), [0, 0], 'nenhuma leitura durante a exibição presa');
  assert.deepEqual(await right.evaluate(() => window.shows), [], 'nenhuma exibição concorrente');
  await left.evaluate(() => window.release()); await settle(['B espera a vez'], 'o preso de A fecha e B aparece');
  // 10c. A prova vence na fila: sem servidor o aviso não sai; com a prova renovada sai uma vez.
  const hold = () => left.evaluate(() => new Promise(held => { navigator.locks.request('crewcheck-local:fila', () => { held(); return new Promise(r => { window.free = r; }); }); }));
  const ahead = ms => right.evaluate(ms => { window.clock ??= Date.now; Date.now = () => window.clock() + ms; }, ms);
  await hold(); await from(right, 'prova vencida'); await right.waitForTimeout(200); await ahead(301_000); online = false;
  await left.evaluate(() => window.free()); await right.waitForTimeout(400);
  assert.deepEqual(await right.evaluate(() => window.shows), ['B espera a vez'], 'prova vencida na fila');
  online = true; await right.evaluate(() => window.dispatchEvent(new Event('online'))); await settle(['B espera a vez', 'prova vencida'], 'prova renovada');
  // 10d. Conta revogada ou prazo vencido na fila: o aviso não sai nem volta depois.
  await hold(); await from(right, 'vencido'); await right.waitForTimeout(200); await ahead(1_000_000);
  await left.evaluate(() => window.free()); await right.waitForTimeout(300); await right.evaluate(() => window.dispatchEvent(new Event('online'))); await right.waitForTimeout(300);
  await ahead(0); await right.evaluate(() => window.dispatchEvent(new Event('online')));
  await hold(); await from(right, 'revogado'); await right.waitForTimeout(200); await ahead(301_000); delete accounts['synthetic-B'];
  await left.evaluate(() => window.free()); await right.waitForTimeout(500); accounts['synthetic-B'] = 'owner-bbbb';
  await right.evaluate(() => window.dispatchEvent(new Event('online'))); await right.waitForTimeout(300);
  assert.deepEqual(await right.evaluate(() => window.shows), ['B espera a vez', 'prova vencida'], 'vencido e revogado não aparecem');
  await settle([], 'sessão revogada fecha os avisos');
  await slow.close();
  // 11. Token de uma conta com usuário salvo de outra, ou servidor fora: nada aparece.
  const mixed = await browser.newContext();
  await mixed.addInitScript(() => { window.made = []; window.Notification = class { static permission = 'granted'; constructor(title) { window.made.push(title); } close() {} }; });
  const mix = await mixed.newPage(); await mix.goto(origin);
  await mix.evaluate(() => { localStorage.setItem('crewcheck_auth_token', 'synthetic-B'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-aaaa', email: 'owner-aaaa@example.invalid' })); });
  await from(mix, 'dado de A com token de B'); await mix.waitForTimeout(400);
  assert.deepEqual(await mix.evaluate(() => window.made), [], 'mistura de token e usuário');
  online = false;
  await mix.evaluate(() => { localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-bbbb' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); });
  await from(mix, 'sem prova'); await mix.waitForTimeout(300);
  assert.deepEqual(await mix.evaluate(() => window.made), [], 'servidor fora');
  // A rede volta: o aviso que esperava aparece uma vez. Se a conta mudar antes, ele é descartado.
  online = true; await mix.evaluate(() => window.dispatchEvent(new Event('online'))); await mix.waitForFunction(() => window.made.length === 1);
  online = false; await login(mix, 'synthetic-A', 'owner-aaaa'); await from(mix, 'espera de A'); await mix.waitForTimeout(300);
  await login(mix, 'synthetic-B', 'owner-bbbb'); online = true; await mix.evaluate(() => window.dispatchEvent(new Event('online'))); await mix.waitForTimeout(300);
  assert.deepEqual(await mix.evaluate(() => window.made), ['sem prova'], 'espera não atravessa a troca de conta');
  await mix.evaluate(() => { window.made.length = 0; }); const before = reads;
  await Promise.all([from(mix, 'com prova'), from(mix, 'com prova 2')]); await mix.waitForFunction(() => window.made.length === 2);
  assert.equal(reads - before, 1, 'uma só consulta para os dois avisos');
  await mix.waitForTimeout(300); assert.equal(reads - before, 1, 'sem consulta periódica');
  await mixed.close();
  // 12. Sem trava ou sem canal entre abas, aviso com dados da conta é recusado; texto genérico não lê nem fecha nada.
  for (const missing of ['locks', 'BroadcastChannel']) {
    const alone = await browser.newContext(); await alone.addInitScript(seed);
    await alone.addInitScript(missing => { localStorage.setItem('crewcheck_device_notifications', '1'); window.made = []; window.Notification = class { static permission = 'granted'; constructor(title) { window.made.push(title); } close() {} }; if (missing === 'locks') Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined }); else delete window.BroadcastChannel; }, missing);
    const page = await alone.newPage(); await page.goto(origin);
    assert.equal(await page.evaluate(n => window.publish(n).notification, notice), false, 'sem ' + missing);
    await page.waitForTimeout(200); assert.deepEqual(await page.evaluate(() => window.made), []);
    await alone.close();
  }
  // 13. Novo login em outra aba com token e usuário iguais: sem evento storage, o aviso antigo fecha mesmo assim.
  const same = await browser.newContext(); await same.addInitScript(seed);
  await same.addInitScript(() => { window.stored = 0; window.addEventListener('storage', () => window.stored++); window.made = []; window.Notification = class { static permission = 'granted'; constructor(title) { this.title = title; window.made.push(this); } close() { this.closed = true; } }; });
  const old = await same.newPage(); await old.goto(origin); const fresh = await same.newPage(); await fresh.goto(origin);
  const alive = page => page.evaluate(() => window.made.filter(n => !n.closed).map(n => n.title));
  await from(old, 'antes'); await old.waitForFunction(() => window.made.length === 1); await old.waitForTimeout(20);
  await login(fresh, 'synthetic-A', 'owner-aaaa'); await old.waitForTimeout(300);
  assert.deepEqual([await old.evaluate(() => window.stored), await alive(old)], [0, []], 'relogin igual em outra aba');
  await from(old, 'depois'); await old.waitForFunction(() => window.made.length === 2); await old.waitForTimeout(200); assert.deepEqual(await alive(old), ['depois']);
  await same.close();
  // 14. O sistema recusa depois do pedido: quem pediu é avisado e o intervalo não bloqueia nova tentativa.
  const denied = await browser.newContext({ permissions: ['notifications'] }); await denied.addInitScript(seed);
  await denied.addInitScript(() => { localStorage.setItem('crewcheck_device_notifications', '1'); function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); window.Notification = Mobile; window.tries = 0; window.refusals = 0; ServiceWorkerRegistration.prototype.showNotification = async () => { window.tries++; throw new Error('synthetic'); }; });
  const no = await denied.newPage(); await no.goto(origin);
  await no.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; });
  for (const count of [1, 2]) {
    assert.equal(await no.evaluate(n => window.publish(n, () => window.refusals++).notification, { ...notice, notificationCooldownMs: 600_000 }), true);
    await no.waitForFunction(count => window.refusals === count && window.tries === count, count);
  }
  await denied.close();
  // 15. O prazo da espera acaba sem nenhum evento: o aviso sai da memória e a volta da rede não consulta o servidor.
  const late = await browser.newContext(); await late.addInitScript(seed);
  await late.addInitScript(() => { localStorage.setItem('crewcheck_device_notifications', '1'); window.made = []; window.refusals = 0; window.Notification = class { static permission = 'granted'; constructor(title) { window.made.push(title); } close() {} }; });
  const end = await late.newPage(); await end.clock.install(); await end.goto(origin); online = false;
  await end.evaluate(n => window.publish(n, () => window.refusals++), notice); await end.waitForTimeout(300);
  await end.clock.fastForward(601_000); await end.waitForFunction(() => window.refusals === 1);
  online = true; const asked = reads; await end.evaluate(() => window.dispatchEvent(new Event('online'))); await end.waitForTimeout(300);
  assert.deepEqual([reads - asked, await end.evaluate(() => window.made)], [0, []], 'espera vencida');
  await late.close();
  // 16. ON→OFF com o service worker ainda preparando: o aviso não sai, e religar não o ressuscita.
  const off = await browser.newContext({ permissions: ['notifications'] }); await off.addInitScript(seed);
  await off.addInitScript(() => {
    localStorage.setItem('crewcheck_device_notifications', '1'); function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); window.Notification = Mobile;
    window.shows = []; window.refusals = 0; const show = ServiceWorkerRegistration.prototype.showNotification; ServiceWorkerRegistration.prototype.showNotification = function (...args) { window.shows.push(args[0]); return show.apply(this, args); };
    window.hold = () => { const ready = navigator.serviceWorker.ready, gate = new Promise(r => { window.open_ = r; }); window.asked = 0; Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => { window.asked++; return gate.then(() => ready); } }); };
  });
  const sw = await off.newPage(); await sw.goto(origin);
  await sw.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; window.hold(); });
  const put = title => sw.evaluate(([n, title]) => window.publish({ ...n, title, notificationCooldownMs: 600_000 }, () => window.refusals++).notification, [notice, title]);
  const toggle = value => sw.evaluate(value => localStorage.setItem('crewcheck_device_notifications', value), value);
  assert.equal(await put('desligado'), true); await sw.waitForFunction(() => window.asked === 1); await toggle('0');
  await sw.evaluate(() => window.open_()); await sw.waitForFunction(() => window.refusals === 1); await toggle('1');
  await sw.evaluate(() => window.dispatchEvent(new Event('online'))); await sw.waitForTimeout(300);
  assert.deepEqual(await sw.evaluate(() => window.shows), [], 'desligado antes de exibir');
  // 17. O intervalo é por conta: A avisou, e B recebe o próprio aviso da mesma ocorrência. Repetição em B fica calada.
  assert.equal(await put('ligado'), true); await sw.waitForFunction(() => window.shows.length === 1);
  await login(sw, 'synthetic-B', 'owner-bbbb'); assert.equal(await put('ligado'), true, 'B não é calada por A');
  await sw.waitForFunction(() => window.shows.length === 2); assert.equal(await put('ligado'), false, 'repetição de B');
  // 18. Conta que o servidor identifica só por e-mail não prova dono estável.
  accounts['synthetic-mail'] = '';
  await sw.evaluate(() => { window.shows.length = 0; localStorage.setItem('crewcheck_auth_token', 'synthetic-mail'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ email: 'mail@example.invalid' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); });
  const mailReads = reads; await from(sw, 'só e-mail'); await sw.waitForTimeout(500);
  assert.ok(reads > mailReads); assert.deepEqual(await sw.evaluate(() => window.shows), [], 'só e-mail');
  await off.close();
  // 19. A API existe mas falha: canal que não abre, canal mudo e trava recusada não servem de coordenação.
  for (const broken of ['canal não abre', 'canal mudo', 'trava recusada']) {
    const weak = await browser.newContext(); await weak.addInitScript(seed);
    await weak.addInitScript(broken => {
      localStorage.setItem('crewcheck_device_notifications', '1'); window.made = []; window.Notification = class { static permission = 'granted'; constructor(title) { window.made.push(title); } close() {} };
      if (broken === 'canal não abre') window.BroadcastChannel = class { constructor() { throw new Error('synthetic'); } };
      if (broken === 'canal mudo') window.BroadcastChannel = class { postMessage() {} close() {} };
      if (broken === 'trava recusada') navigator.locks.request = async () => { throw new Error('synthetic'); };
    }, broken);
    const page = await weak.newPage(); await page.goto(origin); await page.waitForTimeout(100);
    for (const title of ['um', 'dois']) await page.evaluate(([n, title]) => window.publish({ ...n, title }).notification, [notice, title]);
    await page.waitForTimeout(400); assert.deepEqual(await page.evaluate(() => window.made), [], broken);
    await weak.close();
  }
  // 20. ON→OFF→ON antes de o service worker ficar pronto, na mesma aba e vindo de outra: o aviso antigo não volta.
  // 21. Service worker que nunca fica pronto: o pedido termina sozinho no prazo e larga o conteúdo.
  const stuck = await browser.newContext({ permissions: ['notifications'] }); await stuck.addInitScript(seed);
  await stuck.addInitScript(() => {
    if (!localStorage.getItem('crewcheck_device_notifications')) localStorage.setItem('crewcheck_device_notifications', '1'); function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); window.Notification = Mobile;
    window.shows = []; window.refusals = 0; const show = ServiceWorkerRegistration.prototype.showNotification; ServiceWorkerRegistration.prototype.showNotification = function (...args) { window.shows.push(args[0]); return show.apply(this, args); };
    window.hold = () => { const ready = navigator.serviceWorker.ready, gate = new Promise(r => { window.open_ = r; }); window.asked = 0; Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => { window.asked++; return gate.then(() => ready); } }); };
  });
  const wire = async page => { await page.goto(origin); await page.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; window.hold(); }); };
  const main = await stuck.newPage(); await main.clock.install(); await wire(main);
  const other = await stuck.newPage(); await other.goto(origin);
  const send = title => main.evaluate(([n, title]) => window.publish({ ...n, title, id: title }, () => window.refusals++).notification, [notice, title]);
  const flip = (page, on) => page.evaluate(on => window.setDevice(on), on);
  for (const [index, page] of [main, other].entries()) {
    assert.equal(await send('antigo ' + index), true); await main.waitForFunction(count => window.asked === count, index + 1);
    await flip(page, false); await main.waitForFunction(count => window.refusals === count, index + 1); await flip(page, true);
  }
  assert.equal(await main.evaluate(n => { const held = { big: 1 }; window.kept = new WeakRef(held); return window.publish({ ...n, title: 'preso', id: 'preso' }, () => { window.refusals++; held.big++; }).notification; }, notice), true);
  await main.waitForFunction(() => window.asked === 3);
  await main.clock.fastForward(601_000); await main.waitForFunction(() => window.refusals === 3);
  const cdp = await stuck.newCDPSession(main); await cdp.send('HeapProfiler.collectGarbage');
  assert.equal(await main.evaluate(() => window.kept.deref() === undefined), true, 'o pedido vencido larga o que guardava');
  await main.evaluate(() => window.open_()); await main.waitForTimeout(300);
  assert.deepEqual(await main.evaluate(() => window.shows), [], 'desligado e religado, ou vencido, não aparece');
  await stuck.close();
  console.log('Device notice PASS: clean install explained, explicit opt-in, local test, service-worker display on mobile, session fence on mobile and desktop (same-account relogin, A→B→A, late and rejected display), two live tabs with concurrent cleanup, server proof before display, no external send.');
}
