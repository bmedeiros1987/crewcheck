import { createHash, randomBytes } from 'node:crypto';
import { conciergeLocationState, conciergeLocationDistanceKm, nearestConciergeLocationLabel } from '../v14335/concierge-location.mjs';

const HEADER = '🚗 Saída Inteligente';
const TTL = 10 * 60_000;
const CONFIRM_TTL = 5 * 60_000;
const MAX = 2000;
const stamp = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clock = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clean = (value, max = 100) => String(value || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max);
const code = value => /^[A-Z]{3}$/.test(String(value || '').trim().toUpperCase()) ? String(value).trim().toUpperCase() : '';
const email = value => String(value || '').trim().toLowerCase();
const privateProfile = p => p?.channel === 'telegram' && p?.chatType === 'private' && p?.linked === true && /^[1-9]\d*$/.test(String(p.chatId || '')) && /^[^@\s]+@[^@\s]+$/.test(email(p.email)) && typeof p.accessKeyHash === 'string' && p.accessKeyHash.length > 0;
const identity = p => privateProfile(p) ? JSON.stringify([String(p.chatId), email(p.email), p.accessKeyHash]) : '';
const cancelled = r => r?.display?.cancelled === true || /^(cancelled|canceled|cancelado)$/i.test(String(r?.day?.status || '').trim());
const selection = records => records.find(r => r?.end instanceof Date && Number.isFinite(+r.end) && (r.legs?.length || /^(ASB|HSB|HSBE|MT|CRM|CBF|EMER)/.test(String(r.code || ''))));
const dateText = d => stamp.format(new Date(d)).replace(/, /g, ' às ');
const flightLine = r => {
  const l = r?.legs?.[0], n = String(l?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
  const from = code(l?.origin), to = code(l?.destination);
  return /^[A-Z0-9]{2,3}\d{2,5}$/.test(n) && from && to ? 'Voo ' + n + ' · ' + from + ' → ' + to : '';
};
const refreshButton = Object.freeze({ text: '📍 Atualizar localização', callback_data: 'cc_nav:entry:saida_localizacao' });

export function createTelegramDeparture(deps) {
  const pending = new Map(), currentRequest = new Map(), messages = new WeakMap();
  const time = () => Number(deps.now ? deps.now() : Date.now());
  const owns = (p, s) => Boolean(privateProfile(p) && s?.roster && email(s.email || s.key) === email(p.email)
    && (!s.key || email(s.key) === email(p.email)) && (!s.chatId || String(s.chatId) === String(p.chatId)) && deps.accessMatches(p, s));
  // Fingerprint only the facts used here. No coordinates or account identifiers are
  // ever included in callback data, the URL, or a provider request beyond the
  // already authorized route calculation after explicit confirmation.
  const proof = (p, s) => createHash('sha256').update(JSON.stringify([identity(p), s.roster, s.preferences?.location || null])).digest('hex');
  const point = airport => {
    const p = deps.airportPoints?.[airport];
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && clean(p.city, 80) ? p : null;
  };
  const city = airport => point(airport) ? clean(point(airport).city, 80) + ' (' + airport + ')' : airport || 'local a confirmar';
  const infer = (records, current, now) => {
    const previous = records.filter(r => r !== current && r?.display?.endConfirmed === true && !cancelled(r) && Number.isFinite(+r.end)
      && +r.end <= now && now - +r.end < 48 * 60 * 60_000 && code(r.legs?.at(-1)?.destination)).at(-1);
    const airport = previous ? code(previous.legs.at(-1).destination) : code(current.legs?.[0]?.origin || current.day?.base);
    if (!airport) return 'Cidade não inferível pela escala; posição física não confirmada.';
    return (previous ? 'Último destino previsto na escala: ' : 'Cidade da apresentação prevista na escala: ') + city(airport) + ' (estimativa, não confirma sua posição física).';
  };
  const recentLocation = (s, now, airport) => {
    const raw = s?.preferences?.location;
    if (!Number.isFinite(raw?.latitude) || !Number.isFinite(raw?.longitude) || !Number.isFinite(now)) return null;
    const state = conciergeLocationState(raw, { now: new Date(now), ttlMs: TTL, airportPoints: deps.airportPoints });
    if (!state.fresh || !state.location) return null;
    const capturedAt = Date.parse(state.location.updatedAt), target = point(airport);
    if (!Number.isFinite(capturedAt) || capturedAt > now || now - capturedAt >= TTL || !target) return null;
    const distance = conciergeLocationDistanceKm(state.location, target);
    if (!Number.isFinite(distance) || distance > 80) return { incompatible: true };
    return { location: state.location, capturedAt, label: clean(nearestConciergeLocationLabel(state.location, deps.airportPoints).label || 'ponto compartilhado', 80) };
  };
  const publicUberUrl = airport => {
    const target = point(airport);
    if (!target) return '';
    // Uses the same public /ul/ hand-off already present in CrewCheck Web.
    // No private pickup coordinates/address, no client ID, no booking.
    const url = new URL('https://m.uber.com/ul/');
    url.searchParams.set('action', 'setPickup');
    url.searchParams.set('pickup', 'my_location');
    url.searchParams.set('dropoff[formatted_address]', 'Aeroporto ' + airport + ' - ' + clean(target.city, 80));
    return url.toString();
  };
  const result = (p, s, lines, buttons = [], expires = Infinity) => {
    const reply = Object.freeze({ reply: [HEADER, ...lines.filter(Boolean)].join('\n') });
    messages.set(reply, { text: reply.reply, buttons, owner: identity(p), proof: proof(p, s), request: currentRequest.get(identity(p))?.id, expires });
    return reply;
  };
  const authorizationError = HEADER + '\nNão consegui confirmar esta conta vinculada. Abra a conversa privada do CrewCierge e confira o vínculo no app.';
  const changed = HEADER + '\nA escala, o vínculo ou a localização mudou. Consulte Saída novamente.';
  async function current(profile) {
    if (!identity(profile)) return null;
    try {
      const p = await deps.getProfile({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
      if (identity(p) !== identity(profile)) return null;
      const s = await deps.loadSnapshot(p);
      if (!owns(p, s)) return null;
      return { p, s };
    } catch { return null; }
  }
  const prune = now => { for (const [token, c] of pending) if (c.expires <= now) pending.delete(token); for (const [owner, r] of currentRequest) if (r.expires <= now) currentRequest.delete(owner); while (pending.size >= MAX) pending.delete(pending.keys().next().value); while (currentRequest.size >= MAX) currentRequest.delete(currentRequest.keys().next().value); };
  const clearOwner = owner => { for (const [token, c] of pending) if (c.owner === owner) pending.delete(token); };
  async function reply(snapshot, profile, query = '/saida') {
    if (privateProfile(profile) && !snapshot?.roster) return HEADER + '\nNão há escala disponível nesta conversa. Sincronize a escala oficial.';
    if (!owns(profile, snapshot)) return authorizationError;
    const active = await current(profile);
    if (!active || proof(active.p, active.s) !== proof(profile, snapshot)) return changed;
    const p = active.p, s = active.s, now = time(), owner = identity(p), fingerprint = proof(p, s);
    const confirm = /^\/saida_confirmar_([a-f0-9]{10})(?:@\w+)?$/i.exec(String(query || '').trim());
    const refresh = /^\/saida_localizacao(?:@\w+)?$/i.test(String(query || '').trim());
    prune(now);
    if (!confirm) { currentRequest.set(owner, { id: randomBytes(10).toString('hex'), expires: now + TTL }); clearOwner(owner); }
    if (refresh) {
      clearOwner(owner);
      return result(p, s, ['Envie sua localização atual pelo clipe 📎 → Localização. Depois abra Saída novamente.'], []);
    }
    const records = deps.programs(s.roster);
    const record = selection(records.filter(r => +r.end >= now));
    const planned = record?.display?.planned === true ? 'Escala planejada; confirme na fonte oficial.' : '';
    const notes = (lines, buttons = []) => result(p, s, [...lines, planned], buttons);
    if (!record) return notes(['Sem deslocamento confirmado na escala disponível.']);
    if (cancelled(record)) return notes(['Programação cancelada na escala. Não calculei deslocamento.']);
    if (/^(HSB|HSBE)(?:\b|_)/.test(String(record.code || ''))) return notes(['Sobreaviso em casa: aguarde acionamento e apresentação confirmada. Não há deslocamento confirmado.']);
    const apz = record.display?.presentationConfirmed === true && Number.isFinite(record.display.publishedStart) ? record.display.publishedStart : null;
    const airport = code(record.legs?.[0]?.origin || record.day?.base), base = code(s.roster.base), flight = flightLine(record);
    if (apz === null || !airport || !base) return notes(['Apresentação, aeroporto ou base não confirmados na escala. Não calculei saída.']);
    const apzLine = 'Apresentação ' + dateText(apz) + ' · ' + airport + ' (UTC−03, relógio da escala)';
    if (apz <= now) return notes(['A apresentação desta programação já passou.', apzLine, flight, 'Deslocamento e chegada não confirmados.']);
    if (airport !== base) return notes([apzLine, flight, 'Programação fora da base; hotel, apresentação no hotel e pickup da van não estão confirmados. Confira o transporte da empresa.', infer(records, record, now)]);
    if (!point(airport)) return notes([apzLine, flight, 'Destino público não validado. Confira o aeroporto no app; não calculei saída.']);
    const recent = recentLocation(s, now, airport);
    if (confirm) {
      const token = confirm[1].toLowerCase(), c = pending.get(token);
      if (!c || c.owner !== owner) return HEADER + '\nConfirmação expirada ou indisponível. Abra Saída novamente.';
      pending.delete(token);
      if (c.proof !== fingerprint || c.expires <= now || c.request !== currentRequest.get(owner)?.id || !recent?.location) return notes([apzLine, flight, 'A localização ou a escala mudou. Atualize sua localização e consulte novamente.'], [[refreshButton]]);
      // The only route call occurs after a unique, unexpired confirmation for
      // this account + exact roster + exact recent, geographically compatible point.
      let route = null;
      try { route = await deps.travel(recent.location, airport); } catch {}
      const fresh = await current(p), after = time();
      if (!fresh || proof(fresh.p, fresh.s) !== fingerprint || c.request !== currentRequest.get(owner)?.id || !recentLocation(fresh.s, after, airport)?.location || apz <= after) return changed;
      if (!route || !Number.isFinite(route.minutes) || route.minutes <= 0 || !Number.isFinite(route.distanceKm) || route.distanceKm <= 0 || route.distanceKm > 250) {
        return notes([apzLine, flight, 'Rota não confirmada. Abra a Saída Inteligente no app para conferir.'], [[refreshButton]]);
      }
      const window = deps.calculateWindow(new Date(apz), route);
      const leaveAt = +window.leave, minutes = window.routeMinutes, margin = window.leadMinutes - minutes;
      if (!Number.isFinite(leaveAt) || leaveAt >= apz || !Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(margin) || margin < 0) return notes([apzLine, flight, 'Não consegui confirmar a previsão de saída.'], [[refreshButton]]);
      const leaveLine = (leaveAt <= after ? 'Saída recomendada já passou: ' : 'Saia às ') + clock.format(new Date(leaveAt)) + ' (' + dateText(leaveAt).split(' às ')[0] + ')';
      const uber = publicUberUrl(airport);
      return result(p, s, [
        leaveLine,
        'Apresentação ' + clock.format(new Date(apz)) + ' (' + dateText(apz).split(' às ')[0] + ', ' + airport + ') · trajeto ' + minutes + ' min · margem ' + margin + ' min',
        flight, planned,
        'Referência: ponto confirmado por você; ' + (route.trafficAware ? 'trânsito disponível nesta consulta.' : 'tempo estimado, confirme o trânsito.') + ' UTC−03.',
        uber ? 'Uber: confira destino, origem e preço antes de confirmar.' : 'Se precisar de Uber, informe manualmente o destino e confira o preço.',
      ], [[refreshButton], ...(uber ? [[{ text: '🚕 Pedir Uber', url: uber }]] : [])], Math.min(apz, recent.capturedAt + TTL));
    }
    clearOwner(owner);
    if (!recent?.location) return notes([apzLine, flight, infer(records, record, now), recent?.incompatible ? 'O último ponto não é compatível com a região da apresentação.' : 'Localização atual não confirmada.', 'Compartilhe sua localização atual para calcular a saída.'], [[refreshButton]]);
    const token = randomBytes(5).toString('hex'), expires = Math.min(now + CONFIRM_TTL, recent.capturedAt + TTL);
    pending.set(token, { owner, proof: fingerprint, request: currentRequest.get(owner)?.id, expires });
    return result(p, s, [apzLine, flight, 'Último ponto compartilhado: ' + recent.label + ' · ' + dateText(recent.capturedAt) + '.', 'Você ainda está no mesmo ponto que compartilhou? Confirme para calcular a rota.', planned], [
      [{ text: '✅ Confirmar último ponto', callback_data: 'cc_nav:entry:saida_confirmar_' + token }], [refreshButton],
    ], expires);
  }
  const message = value => (value && typeof value === 'object' ? messages.get(value) : null) || null;
  async function canSend(chatId, msg) {
    if (!msg || msg.expires <= time() || !msg.request || msg.request !== currentRequest.get(msg.owner)?.id || currentRequest.get(msg.owner)?.expires <= time()) return false;
    const p = await deps.getProfile({ chat: { id: chatId, type: 'private' }, from: { id: chatId } }).catch(() => null);
    if (!p || identity(p) !== msg.owner) return false;
    const s = await deps.loadSnapshot(p).catch(() => null);
    return owns(p, s) && proof(p, s) === msg.proof && msg.request === currentRequest.get(msg.owner)?.id && msg.expires > time();
  }
  const markup = (msg, existing) => {
    const rows = existing?.inline_keyboard || [[{ text: '🚗 Saída', callback_data: 'cc_nav:entry:saida' }, { text: '🏠 Início', callback_data: 'cc_nav:entry:home' }]];
    return { inline_keyboard: [...msg.buttons, ...rows] };
  };
  return { reply, message, canSend, markup };
}
