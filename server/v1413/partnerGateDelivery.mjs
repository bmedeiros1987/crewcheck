import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

// Outbound webhook transport: signing, secret storage and SSRF protection.
const keyOf = material => {
  if (typeof material !== 'string' || material.length < 32) throw Object.assign(new Error('Webhook encryption is not configured.'), { status: 503, code: 'WEBHOOK_ENCRYPTION_UNAVAILABLE' });
  return crypto.createHash('sha256').update(material).digest();
};
export function sealSecret(secret, material) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', keyOf(material), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map(x => typeof x === 'string' ? x : x.toString('base64url')).join('.');
}
export function openSecret(sealed, material) {
  const [version, iv, tag, data] = String(sealed).split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw Object.assign(new Error('Invalid secret'), { code: 'WEBHOOK_SECRET_INVALID' });
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyOf(material), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
export const signWebhook = (secret, timestamp, raw) => `v1=${crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`;

const blocked4 = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked4.addSubnet(ip, bits, 'ipv4');
const global6 = new net.BlockList(), blocked6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
// Teredo, documentation and 6to4 can embed or stand for non-public destinations.
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked6.addSubnet(ip, bits, 'ipv6');
export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked4.check(address, 'ipv4');
  return family === 6 && global6.check(address, 'ipv6') && !blocked6.check(address, 'ipv6');
}
export function normalizeWebhookUrl(value) {
  let url;
  try { url = new URL(typeof value === 'string' ? value.trim() : ''); } catch { return ''; }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || net.isIP(host.replace(/^\[|\]$/g, ''))
    || !host.includes('.') || /\.(local|internal|localhost|home\.arpa)$/.test(host)) return '';
  url.hash = '';
  return url.href.length <= 1000 ? url.href : '';
}

/** One POST, no redirects. The checked address is the one connected to, so DNS cannot be swapped in between. */
export function createWebhookSender({ lookup = dns.lookup, isAllowed = isPublicAddress, timeoutMs = 8000, ca, port = 443 } = {}) {
  return ({ url, headers, raw }) => new Promise(resolve => {
    let settled = false;
    const done = result => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const safeLookup = (host, options, callback) => lookup(host, { ...options, all: true }, (error, answers) => {
      if (error) return callback(error);
      if (!answers.length || answers.some(x => !isAllowed(x.address))) return callback(Object.assign(new Error('blocked'), { code: 'BLOCKED_ADDRESS' }));
      return options.all ? callback(null, answers) : callback(null, answers[0].address, answers[0].family);
    });
    const request = https.request(url, { method: 'POST', agent: false, lookup: safeLookup, ca, port,
      headers: { ...headers, 'content-length': Buffer.byteLength(raw) } }, response => {
      response.destroy(); // The status is the whole answer; the body is never read.
      done({ status: response.statusCode || 0, error: response.statusCode >= 300 && response.statusCode < 400 ? 'REDIRECT_REJECTED' : null });
    });
    const timer = setTimeout(() => { done({ status: 0, error: 'TIMEOUT' }); request.destroy(); }, timeoutMs);
    request.on('error', error => done({ status: 0, error: String(error.code || 'NETWORK_ERROR').slice(0, 48) }));
    request.end(raw);
  });
}
