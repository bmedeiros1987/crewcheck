/**
 * Hands a file from the Android app to the phone's browser, which saves it to Downloads.
 * The app encrypts the file and keeps the key in the link's fragment: this server only
 * holds unreadable bytes, in memory, for a few minutes.
 */
import crypto from 'node:crypto';

const MAX_FILE_BYTES = 12 * 1024 * 1024 + 4096;
const MAX_TOTAL_BYTES = 48 * 1024 * 1024;
const MAX_FILES_PER_OWNER = 3;
const TTL_MS = 10 * 60_000;

function json(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readBytes(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Keep draining, without storing, so the client still receives the answer.
      if (size <= limit) chunks.push(chunk); else chunks.length = 0;
    });
    req.on('end', () => resolve(size > limit ? null : Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('aborted')));
  });
}

function page(nonce) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>CrewCheck · Download</title>
<style nonce="${nonce}">:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#f4f3fb;color:#071d33}main{max-width:26rem;padding:24px;text-align:center}h1{font-size:1.35rem;margin:0 0 8px}p{margin:0 0 20px;overflow-wrap:anywhere}button{min-height:48px;padding:0 24px;border:0;border-radius:14px;background:#071d33;color:#fff;font:inherit;font-weight:700}@media(prefers-color-scheme:dark){body{background:#061426;color:#eef4fb}button{background:#eef4fb;color:#071d33}}</style></head>
<body><main><h1 id="title" role="status">Preparando o arquivo…</h1><p id="detail"></p><button id="save" type="button" hidden>Baixar de novo</button></main>
<script nonce="${nonce}">(async()=>{
const title=document.getElementById('title'),detail=document.getElementById('detail'),save=document.getElementById('save');
try{
  const raw=Uint8Array.from(atob(location.hash.slice(1).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const response=await fetch(location.pathname+'/data',{cache:'no-store',credentials:'omit'});
  if(!response.ok)throw new Error('expired');
  const sealed=await response.arrayBuffer();
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.slice(0,12)},key,sealed.slice(12));
  const length=new DataView(plain).getUint32(0);
  const file=JSON.parse(new TextDecoder().decode(plain.slice(4,4+length)));
  const url=URL.createObjectURL(new Blob([plain.slice(4+length)],{type:file.type}));
  const download=()=>{const link=document.createElement('a');link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();};
  save.onclick=download;save.hidden=false;
  title.textContent='Download iniciado';
  detail.textContent=file.name+' fica na pasta Downloads do celular. Depois, volte ao CrewCheck.';
  download();
}catch{title.textContent='Este download expirou';detail.textContent='Volte ao CrewCheck e exporte o arquivo de novo.';}
})();</script></body></html>`;
}

/** `identify(req)` returns a stable owner key for the signed-in account, or '' when there is none. */
export function createDownloadRelay({ identify, now = Date.now }) {
  const files = new Map();
  const total = () => [...files.values()].reduce((sum, file) => sum + file.bytes.length, 0);
  const sweep = () => { for (const [id, file] of files) if (file.expiresAt <= now()) files.delete(id); };
  setInterval(sweep, 60_000).unref();

  async function store(req, res) {
    const owner = identify(req);
    if (!owner) { req.resume(); return json(res, 401, { ok: false, message: 'Entre na sua conta para baixar o arquivo.' }); }
    const bytes = await readBytes(req, MAX_FILE_BYTES).catch(() => null);
    if (!bytes) return json(res, 413, { ok: false, message: 'Arquivo grande demais para baixar pelo aplicativo.' });
    if (bytes.length < 32) return json(res, 400, { ok: false, message: 'Arquivo vazio.' });
    sweep();
    const mine = [...files].filter(([, file]) => file.owner === owner);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - MAX_FILES_PER_OWNER + 1))) files.delete(id);
    if (total() + bytes.length > MAX_TOTAL_BYTES) return json(res, 503, { ok: false, message: 'Muitos downloads agora. Tente de novo em alguns minutos.' });
    const id = crypto.randomBytes(18).toString('base64url');
    files.set(id, { owner, bytes, expiresAt: now() + TTL_MS });
    return json(res, 201, { ok: true, id });
  }

  return async function handleDownloadRelay(req, res, url) {
    if (url.pathname === '/api/downloads') {
      if (req.method !== 'POST') json(res, 405, { ok: false, message: 'Método não permitido.' });
      else await store(req, res);
      return true;
    }
    const match = /^\/api\/downloads\/([A-Za-z0-9_-]{24})(\/data)?$/.exec(url.pathname);
    if (!match) return false;
    if (req.method !== 'GET') { json(res, 405, { ok: false, message: 'Método não permitido.' }); return true; }
    if (!match[2]) {
      const nonce = crypto.randomBytes(16).toString('base64');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      });
      res.end(page(nonce));
      return true;
    }
    sweep();
    const file = files.get(match[1]);
    if (!file) { json(res, 404, { ok: false, message: 'Download expirado.' }); return true; }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': file.bytes.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(file.bytes);
    return true;
  };
}
