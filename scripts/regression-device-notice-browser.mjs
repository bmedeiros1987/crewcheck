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
  // 3. Sair ou trocar de conta fecha o aviso local, sem tocar nos demais.
  await pwa.evaluate(async () => (await navigator.serviceWorker.ready).showNotification('de outro módulo', { tag: 'outro' }));
  await pwa.evaluate(() => { localStorage.setItem('crewcheck_auth_token', 'synthetic-B'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-BBBB' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); });
  await until(list => !list.includes('Portão alterado') && list.includes('de outro módulo'), 'aviso da conta anterior fechado');
  // 4. Conta trocada com a página fechada: a abertura seguinte limpa a sobra.
  await pwa.evaluate(() => window.CrewCheckPremium.notify('Aviso de B', ''));
  await until(list => list.includes('Aviso de B'), 'aviso de B');
  await pwa.evaluate(() => { localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'owner-AAAA' })); });
  await pwa.reload();
  await until(list => !list.includes('Aviso de B'), 'sobra de B fechada na abertura');
  console.log('Device notice PASS: clean install explained, explicit opt-in, local test, service-worker display on mobile, account fence, no external send.');
} finally { await browser.close(); server.close(); }
