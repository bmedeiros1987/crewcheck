import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
// Navegador real, service worker real de avisos e dados fictícios. Nenhum envio externo.
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url);
const { chromium } = require('playwright');
const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import './client/src/lib/crewcheckPremiumRuntime';import{publishCrewCheckNotice}from'./client/src/components/pulse/pulseRuntime';import{DeviceNotificationReadiness}from'./client/src/components/notifications/DeviceNotificationReadiness';window.publish=publishCrewCheckNotice;createRoot(document.getElementById('root')).render(<DeviceNotificationReadiness/>);`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'alias', setup(b) { b.onResolve({ filter: /\.css$/ }, () => ({ path: 'css', namespace: 'style' })); b.onLoad({ filter: /.*/, namespace: 'style' }, () => ({ contents: '', loader: 'js' })); b.onResolve({ filter: /^@\// }, ({ path: p }) => ({ path: path.resolve('client/src', p.slice(2) + '.ts') })); } }] });
const files = { '/fixture.js': ['text/javascript', bundle.outputFiles[0].text], '/sw.js': ['text/javascript', fs.readFileSync('client/public/crewcheck-push-offline.js', 'utf8') + "\nself.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));"] };
const server = http.createServer((req, res) => { const [type, body] = files[req.url] || ['text/html', '<div id="root"></div><script src="/fixture.js"></script>']; res.setHeader('content-type', type); res.end(body); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
// O headless shell não guarda notificações; o Chromium completo guarda.
const browser = await chromium.launch({ args: ['--no-sandbox'], ...process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : { channel: 'chromium' } });
const seed = () => { if (!localStorage.getItem('crewcheck_auth_token')) { localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-AAAA' })); } };
const notice = { id: 'n1', title: 'Portão alterado', detail: 'LA0000 · fictício', systemNotification: 'always', notificationCooldownMs: 0 };
try {
  // 1. Instalação limpa do Android: permissão concedida, chave do CrewCheck ainda desligada.
  const android = await browser.newContext();
  await android.addInitScript(seed);
  await android.addInitScript(() => { window.sent = []; window.CrewCheckNative = { permissionStatus: () => JSON.stringify({ notifications: true, notificationAppEnabled: true, notificationChannelEnabled: true }), notify: title => { window.sent.push(title); return true; } }; });
  const app = await android.newPage(); await app.goto(origin);
  assert.equal(await app.evaluate(n => window.publish(n).notification, notice), false, 'permissão do Android sozinha não liga os avisos');
  await app.getByText('os avisos do CrewCheck estão desligados aqui', { exact: false }).waitFor();
  await app.getByRole('button', { name: 'Testar agora' }).click();
  await app.getByText('Teste pedido ao aparelho.', { exact: false }).waitFor();
  await app.getByRole('button', { name: 'Ligar avisos neste aparelho' }).click();
  assert.equal(await app.getByRole('button', { name: 'Ligar avisos neste aparelho' }).count(), 0);
  assert.equal(await app.evaluate(n => window.publish(n).notification, notice), true);
  assert.deepEqual(await app.evaluate(() => window.sent), ['CrewCheck · teste', 'Portão alterado']);
  await android.close();
  // 2. Navegador de celular: new Notification lança TypeError, como no Chrome do Android.
  const mobile = await browser.newContext({ permissions: ['notifications'] });
  await mobile.addInitScript(seed);
  await mobile.addInitScript(() => { localStorage.setItem('crewcheck_device_notifications', '1'); const Real = window.Notification; function Mobile() { throw new TypeError('Illegal constructor'); } Object.defineProperty(Mobile, 'permission', { get: () => 'granted' }); Mobile.requestPermission = Real.requestPermission.bind(Real); window.Notification = Mobile; });
  const pwa = await mobile.newPage(); await pwa.goto(origin);
  assert.equal(await pwa.evaluate(() => window.CrewCheckPremium.notify('sem worker', '')), false, 'sem service worker não pode declarar sucesso');
  await pwa.evaluate(async () => { const claimed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); await navigator.serviceWorker.register('/sw.js'); if (!navigator.serviceWorker.controller) await claimed; });
  const shown = () => pwa.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title));
  const until = async (check, label) => { for (let i = 0; i < 50; i++) { if (check(await shown())) return; await pwa.waitForTimeout(50); } assert.fail(label + ': ' + JSON.stringify(await shown())); };
  assert.equal(await pwa.evaluate(n => window.publish(n).notification, notice), true);
  await until(list => list.includes('Portão alterado'), 'aviso exibido pelo service worker');
  // Nada do conteúdo ou da conta fica na tag ou nos dados guardados pelo navegador.
  const stored = await pwa.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => JSON.stringify([n.tag, n.data])).join());
  assert.doesNotMatch(stored, /LA0000|Port|owner-|synthetic/);
  const login = (page, token, id) => page.evaluate(([token, id]) => { window.dispatchEvent(new Event('crewcheck:auth-will-change')); localStorage.setItem('crewcheck_auth_token', token); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id })); window.dispatchEvent(new Event('crewcheck:auth-changed')); }, [token, id]);
  const notify = title => pwa.evaluate(title => window.CrewCheckPremium.notify(title, ''), title);
  // 3. Mesma conta, mesmo token, novo login: a sessão anterior não sobra. Outros módulos ficam.
  await pwa.evaluate(async () => (await navigator.serviceWorker.ready).showNotification('de outro módulo', { tag: 'outro' }));
  await login(pwa, 'synthetic-A', 'owner-AAAA');
  await until(list => !list.includes('Portão alterado') && list.includes('de outro módulo'), 'relogin da mesma conta');
  // 4. showNotification lento: A→B termina depois de B avisar. Só o de A fecha.
  await pwa.evaluate(async () => { const reg = await navigator.serviceWorker.ready, real = reg.showNotification.bind(reg); window.realShow = real; reg.showNotification = async (...args) => { if (args[0].startsWith('Lento')) await new Promise(r => { window.release = r; }); if (args[0].startsWith('Recusado')) throw new Error('synthetic'); return real(...args); }; });
  await notify('Lento de A'); await pwa.waitForFunction(() => window.release);
  await login(pwa, 'synthetic-B', 'owner-BBBB');
  await notify('Aviso de B'); await until(list => list.includes('Aviso de B'), 'aviso de B');
  await pwa.evaluate(() => window.release());
  await pwa.waitForTimeout(400);
  await until(list => !list.includes('Lento de A') && list.includes('Aviso de B'), 'só o atrasado de A fecha');
  // 5. Recusa do navegador não gera erro solto nem apaga o aviso atual.
  const errors = []; pwa.on('pageerror', error => errors.push(error.message));
  await notify('Recusado de B'); await pwa.waitForTimeout(100);
  assert.deepEqual(errors, []); assert((await shown()).includes('Aviso de B'));
  // 6. A→B→A com o mesmo token enquanto o primeiro A ainda está pendente.
  await login(pwa, 'synthetic-A', 'owner-AAAA');
  await pwa.evaluate(() => { window.release = null; }); await notify('Lento de A1'); await pwa.waitForFunction(() => window.release);
  await login(pwa, 'synthetic-B', 'owner-BBBB'); await login(pwa, 'synthetic-A', 'owner-AAAA');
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
  const say = title => desk.evaluate(title => window.CrewCheckPremium.notify(title, 'LA0000'), title);
  await say('A1'); assert.deepEqual(await open(), ['A1']);
  assert.doesNotMatch(await desk.evaluate(() => window.made[0].tag), /A1|LA0000|owner/);
  await login(desk, 'synthetic-A', 'owner-AAAA'); assert.deepEqual(await open(), [], 'relogin da mesma conta');
  await say('A2'); await login(desk, 'synthetic-B', 'owner-BBBB'); await say('B1'); assert.deepEqual(await open(), ['B1']);
  await desk.evaluate(() => window.dispatchEvent(new Event('crewcheck:auth-expired'))); assert.deepEqual(await open(), []);
  await say('B2'); await desk.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_auth_token' }))); assert.deepEqual(await open(), []);
  await computer.close();
  console.log('Device notice PASS: clean install explained, explicit opt-in, local test, service-worker display on mobile, session fence on mobile and desktop (same-account relogin, A→B→A, late and rejected display), no external send.');
} finally { await browser.close(); server.close(); }
