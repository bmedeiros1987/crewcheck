import { randomUUID } from 'node:crypto';
import { pharmacyResultsText } from './place-results.mjs';

const replies = new WeakSet();
const LIMIT = 3900;
const LABEL = 'Ver rota';

// Only destination-only coordinates projected by place-results qualify.
// Never transmit a GPS origin, API key, account, or tracking parameters.
export function validatedPlaceRoute(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.host !== 'www.google.com' || url.pathname !== '/maps/dir/' || url.username || url.password || url.hash) return '';
    const entries = [...url.searchParams];
    if (entries.length !== 2 || url.searchParams.get('api') !== '1') return '';
    const parts = (url.searchParams.get('destination') || '').split(',');
    if (parts.length !== 2 || parts.some(p => !p.trim() || !Number.isFinite(Number(p)))) return '';
    const [lat, lon] = parts.map(Number);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return '';
    return 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lon;
  } catch { return ''; }
}

// The private marker prevents user/provider-controlled prose from becoming a
// clickable entity. Measure offsets only after display text is fully formatted.
export function telegramPlaceReply(results, humanize = text => text) {
  const routes = [];
  const nonce = randomUUID();
  const places = results.places.map((place, index) => {
    const url = validatedPlaceRoute(place.routeUrl);
    const marker = url ? 'CC_ROUTE_' + nonce + '_' + index : '';
    if (marker) routes.push({ marker: '↗ Rota: ' + marker, url });
    return { ...place, routeUrl: marker };
  });
  const plain = pharmacyResultsText({ ...results, places });
  let text = String(humanize(plain));
  // A formatter that rewrites a marker cannot silently create a wrong link.
  // Retain the original presentation rather than emitting internal markers.
  if (routes.some(({ marker }) => text.split(marker).length !== 2)) text = plain;
  const entities = [];
  const orderedRoutes = routes.sort((a, b) => text.indexOf(a.marker) - text.indexOf(b.marker));
  for (const { marker, url } of orderedRoutes) {
    const at = text.indexOf(marker);
    if (at < 0) continue;
    text = text.slice(0, at) + '↗ ' + LABEL + text.slice(at + marker.length);
    entities.push({ type: 'text_link', offset: at + 2, length: LABEL.length, url });
  }
  entities.sort((a, b) => a.offset - b.offset);
  // Telegram entity offsets and JavaScript string indices are UTF-16.
  // Drop an entire clipped link, including its arrow, and never split a surrogate.
  let limit = Math.min(LIMIT, text.length);
  for (const e of entities) {
    if (e.offset - 2 < limit && e.offset + e.length > limit) limit = e.offset - 2;
  }
  text = text.slice(0, limit);
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  const complete = entities.filter(e => e.offset + e.length <= text.length);
  // Ordinary responses and POI results without a usable link retain the
  // existing string/voice behavior.
  if (!complete.length) return text;
  const reply = Object.freeze({ reply: text, entities: Object.freeze(complete.map(e => Object.freeze(e))) });
  replies.add(reply);
  return reply;
}

export function telegramPlaceMessage(value) {
  return value && typeof value === 'object' && replies.has(value)
    ? { text: value.reply, entities: value.entities }
    : null;
}
