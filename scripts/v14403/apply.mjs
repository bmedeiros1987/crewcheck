import fs from 'node:fs';

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  if (!source.includes(before)) throw new Error(`[v14403] Ancora nao encontrada: ${label}`);
  return source.replace(before, after);
}

function patchFile(path, transform) {
  const before = fs.readFileSync(path, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(path, after, 'utf8');
}

patchFile('server.mjs', (source) => {
  let next = source;

  next = next.replace(`function callMeBotPhoneConfigured() {
  return Boolean(envAny(['CALLMEBOT_API_KEY', 'CALLMEBOT_KEY']));
}
`, '');
  next = replaceOnce(
    next,
    `function preferredPhoneCallProvider() {
  const preferred = String(envAny(['CREWCHECK_WAKEUP_CALL_PROVIDER']) || 'auto').trim().toLowerCase();
  if (preferred.includes('infobip')) return 'infobip';
  if (preferred.includes('callmebot')) return 'callmebot';
  if (infobipPhoneConfigured()) return 'infobip';
  if (callMeBotPhoneConfigured()) return 'callmebot';
  return 'none';
}
function phoneProviderStatus() {
  const infobip = infobipPublicStatus();
  const callmebot = { provider: 'callmebot', configured: callMeBotPhoneConfigured() };
  const selected = preferredPhoneCallProvider();
  const configured = selected === 'infobip' ? infobip.configured : selected === 'callmebot' ? callmebot.configured : false;
  return { selected, configured, infobip, callmebot, lastInfobipAttempt: infobipLastAttempt };
}`,
    `function phoneProviderStatus() {
  const infobip = infobipPublicStatus();
  return { selected: 'infobip', configured: infobip.configured, infobip, lastInfobipAttempt: infobipLastAttempt };
}`,
    'Infobip como unico provedor telefonico',
  );
  next = next.replace(/async function sendCallMeBotPhoneCall\(phone, text\) \{[\s\S]*?\n\}\nasync function sendInfobipPhoneCall/, 'async function sendInfobipPhoneCall');
  next = replaceOnce(
    next,
    `async function sendAdminPhoneCall(phone, text) {
  const preferred = preferredPhoneCallProvider();
  if (preferred === 'infobip') return sendInfobipPhoneCall(phone, text);
  if (preferred === 'callmebot') {
    if (callMeBotPhoneConfigured()) return sendCallMeBotPhoneCall(phone, text);
    return { ok: false, configured: false, provider: 'callmebot-phone', message: 'CallMeBot selecionado, mas CALLMEBOT_API_KEY não está configurada.' };
  }
  return { ok: false, configured: false, provider: '', message: 'Nenhum provedor de ligação telefônica está configurado.' };
}`,
    `async function sendAdminPhoneCall(phone, text) {
  return sendInfobipPhoneCall(phone, text);
}`,
    'envio telefonico exclusivo Infobip',
  );
  next = next.replace(
    /  const phoneCallMessage = phoneCall[\s\S]*?;\n  return sendJson\(res, 200, \{/,
    `  const phoneCallMessage = phoneCall
    ? 'Infobip conectada para ligações telefônicas Premium.'
    : \`Infobip aguardando: ${'${phoneProvider.infobip.missing.join(\', \')}'} .\`.replace(' .', '.');
  return sendJson(res, 200, {`,
  );
  if (!next.includes('Infobip conectada para ligações telefônicas Premium.')) throw new Error('[v14403] Mensagem exclusiva da Infobip nao aplicada.');
  next = next.replace("'INFOBIP_PHONE_FROM','INFOBIP_FROM','CALLMEBOT_API_KEY','CALLMEBOT_TELEGRAM_CALL_USER'", "'INFOBIP_PHONE_FROM','INFOBIP_FROM','CALLMEBOT_TELEGRAM_CALL_USER'");

  // Keep compatibility endpoints, but do not resurrect email-only link
  // writers, legacy migration or unbound paid calls in the prepared server.
  // A generation-safe usage/refund and call confirmation design is pending.
  next = replaceOnce(
    next,
    `async function handleTelegramLinkStatus(req, res, url) {`,
    `async function handleCallMeBotAuthorize(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: 'Metodo nao permitido.' });
  const user=telegramRequestUser(req, {});
  if (!user.authenticated) return sendJson(res,401,{ok:false,message:'Faça login para continuar.'});
  try {
    if (!await createRadarConciergeFence(req,user.email).current()) return sendJson(res,401,{ok:false,message:'Sessão alterada.'});
  } catch {return sendJson(res,503,{ok:false,message:'Sessão indisponível.'});}
  return sendJson(res,503,{ok:false,code:'ALARM_DELIVERY_REVIEW_REQUIRED',message:'Ligações aguardam revisão de segurança.'});
}
async function handleCallMeBotVerify(req,res) { return handleCallMeBotAuthorize(req,res); }

async function handleTelegramLinkStatus(req, res, url) {`,
    'endpoints CallMeBot protegidos durante revisão',
  );

  next = replaceOnce(
    next,
    `if (url.pathname === '/api/telegram/link/start') return handleTelegramLinkStart(req, res, url);
  if (url.pathname === '/api/telegram/link/status') return handleTelegramLinkStatus(req, res, url);`,
    `if (url.pathname === '/api/telegram/link/start') return handleTelegramLinkStart(req, res, url);
  if (url.pathname === '/api/telegram/link/status') return handleTelegramLinkStatus(req, res, url);
  if (url.pathname === '/api/telegram/callmebot/authorize') return handleCallMeBotAuthorize(req, res, url);
  if (url.pathname === '/api/telegram/callmebot/verify') return handleCallMeBotVerify(req, res, url);`,
    'rotas CallMeBot',
  );

  return next;
});

patchFile('render.yaml', (source) => source
  .replace(`      - key: CALLMEBOT_MODE
        sync: false
      - key: CALLMEBOT_PHONE
        sync: false
      - key: CALLMEBOT_API_KEY
        sync: false
`, ''));

patchFile('.env.example', (source) => source.replace('CALLMEBOT_API_KEY=\n', ''));

patchFile('client/src/pages/TelegramConnectPage.tsx', (source) => {
  let next = source;
  next = next.replace("import { useEffect, useMemo, useState } from 'react';", "import { useEffect, useState } from 'react';");
  next = replaceOnce(
    next,
    `type LinkPayload = { ok?: boolean; linked?: boolean; username?: string; telegramUsername?: string; callMeBotReady?: boolean; callMeBotMessage?: string; link?: string; url?: string; expiresIn?: number; message?: string };`,
    `type LinkPayload = { ok?: boolean; linked?: boolean; username?: string; telegramUsername?: string; callMeBotReady?: boolean; callMeBotAuthorizationRequested?: boolean; callMeBotVerifiedAt?: string; callMeBotLegacyReady?: boolean; callMeBotAuthorizationUrl?: string; callMeBotMessage?: string; link?: string; url?: string; expiresIn?: number; message?: string };`,
    'payload da tela',
  );
  next = next.replace(/\nfunction buildCallMeBotUrl\(username = ''\) \{[\s\S]*?\n\}\n\nexport default function TelegramConnectPage/, '\nexport default function TelegramConnectPage');
  next = next.replace("\n  const callMeBotUrl = useMemo(() => buildCallMeBotUrl(telegramUsername), [telegramUsername]);", '');

  next = replaceOnce(
    next,
    `  async function connectCallMeBot() {
    setBusy(true); setError('');
    try {
      const payload = await authFetch<LinkPayload>('/api/telegram/link/status');
      setStatus(payload || {});
      const refreshedUsername = String(payload?.username || payload?.telegramUsername || '').replace(/^@/, '');
      const target = callMeBotUrl || buildCallMeBotUrl(refreshedUsername);
      if (!target) {
        setError(payload?.callMeBotMessage || 'O CallMeBot exige um @usuário público. No Telegram, abra Configurações > Nome de usuário, crie seu @usuário e depois toque novamente em Conectar CallMeBot.');
        return;
      }
      window.open(target, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setError(err?.message || 'Não foi possível atualizar o usuário do Telegram agora.');
    } finally {
      setBusy(false);
    }
  }`,
    `  async function authorizeCallMeBot() {
    setBusy(true); setError('');
    try {
      const payload = await authFetch<LinkPayload>('/api/telegram/callmebot/authorize', { method: 'POST' });
      setStatus((current) => ({ ...current, ...payload, callMeBotAuthorizationRequested: true }));
      const target = payload.callMeBotAuthorizationUrl || 'https://t.me/CallMeBot_txtbot';
      window.open(target, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setError(err?.message || 'Não foi possível abrir a autorização do CallMeBot.');
    } finally { setBusy(false); }
  }

  async function verifyCallMeBot() {
    setBusy(true); setError('');
    try {
      const payload = await authFetch<LinkPayload>('/api/telegram/callmebot/verify', { method: 'POST' });
      setStatus((current) => ({ ...current, ...payload, callMeBotReady: true }));
    } catch (err: any) {
      setError(err?.message || 'O CallMeBot ainda não confirmou a autorização. Abra o bot, toque em Start/Iniciar e tente novamente.');
    } finally { setBusy(false); }
  }`,
    'acoes de autorizar e verificar',
  );

  next = replaceOnce(
    next,
    `{status.linked && <div className="cc-callmebot"><div><strong>CallMeBot</strong><p>{telegramUsername ? 'Ative também as ligações de teste e os recursos de despertador por chamada usando @' + telegramUsername + '.' : 'O CallMeBot precisa de um @usuário público. O CrewCheck verificará novamente ao tocar no botão.'}</p></div><button type="button" onClick={connectCallMeBot} disabled={busy}>{busy ? 'Verificando…' : 'Conectar CallMeBot'}</button></div>}`,
    `{status.linked && <div className="cc-callmebot"><div><strong>CallMeBot · ligações via Telegram</strong><p>{status.callMeBotMessage || (telegramUsername ? 'Autorize o bot para receber chamadas no Telegram.' : 'Crie um @usuário público no Telegram para continuar.')}</p>{status.callMeBotAuthorizationRequested && !status.callMeBotReady && <small>O teste usa uma ligação da franquia e só é descontado se o CallMeBot aceitar.</small>}</div>{status.callMeBotReady ? <span className="cc-callmebot-ready">Ativo</span> : status.callMeBotAuthorizationRequested ? <button type="button" onClick={verifyCallMeBot} disabled={busy}>{busy ? 'Testando…' : 'Testar e concluir'}</button> : <button type="button" onClick={authorizeCallMeBot} disabled={busy || !telegramUsername}>{busy ? 'Abrindo…' : 'Autorizar CallMeBot'}</button>}</div>}`,
    'fluxo visual CallMeBot',
  );
  next = next.replace('.cc-callmebot button{flex:0 0 auto;', '.cc-callmebot-ready{flex:0 0 auto;padding:10px 14px;border-radius:999px;background:#103126;border:1px solid #2f8f6d;color:#82efc3;font-weight:900}.cc-callmebot small{display:block;margin-top:7px;color:#adc3db}.cc-callmebot button{flex:0 0 auto;');
  return next;
});

console.log('[crewcheck:prepare] v14.4.03 CallMeBot onboarding e verificacao aplicados.');
