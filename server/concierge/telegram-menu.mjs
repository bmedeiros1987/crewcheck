import { randomBytes } from 'node:crypto';
import { radarSourceEpoch } from '../../shared/gate-query-day.mjs';
import { RADAR_FIELD_FRESH_MS } from '../../shared/radar-field-evidence.mjs';

const pages = {
  // Short root: the five daily questions first, everything else under Mais.
  home: [['📊 Status', 'status'], ['📅 Programação', 'programacao'], ['🏨 Pernoite', 'hoteis'], ['🚗 Saída', 'saida'], ['🧾 Diárias', 'diarias'], ['➕ Mais', 'more'], ['🚨 Emergência', 'emergencia']],
  status: [['📅 Escala', 'escala'], ['🚪 Portão', 'portao'], ['🚗 Saída', 'saida'], ['🏨 Pernoite', 'hoteis'], ['📖 Regulamentação', 'conformidade'], ['🗓️ Rotina', 'rotina'], ['🌤️ Meteorologia', 'weather'], ['➕ Mais', 'home'], ['🔄 Atualizar', 'status_refresh'], ['♻️ Reiniciar', 'reset']],
  programacao: [['📅 Hoje', 'hoje'], ['📆 Amanhã', 'amanha'], ['⏭️ Próxima', 'proximo'], ['✈️ Escala', 'escala'], ['📡 Radar', 'radar'], ['🚪 Portão', 'portao'], ['🏠 Início', 'home']],
  transporte: [['🚗 Saída', 'saida'], ['🏠 Início', 'home']],
  regulamentacao: [['📋 Revisar escala', 'conformidade'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  more: [['🌤️ Meteorologia', 'weather'], ['🌿 Bem-estar', 'wellness'], ['📖 Regulamentação', 'regulamentacao'], ['💰 Financeiro', 'financeiro'], ['🔄 Atualizar', 'refresh'], ['🏠 Início', 'home']],
  weather: [['🌤️ METAR', 'metar'], ['🌤️ TAF', 'taf'], ['📻 ATIS', 'atis'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  wellness: [['🏥 Hospitais', 'hospitais'], ['💊 Farmácias', 'farmacias'], ['🏋️ Academias', 'academias'], ['🗓️ Rotina', 'rotina'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  hoteis: [['🕘 Histórico', 'historico_pernoites'], ['📝 Hotel no app', 'informar_hotel'], ['🛏️ Quarto no app', 'adicionar_quarto'], ['🏠 Início', 'home']],
  duty: [['📖 Fundamento', 'duty_basis'], ['↩️ Voltar', 'regulamentacao'], ['🏠 Início', 'home']],
  duty_details: [['↩️ Voltar', 'duty_summary'], ['🏠 Início', 'home']],
};
const pageText = {
  programacao: 'Programação · escolha uma consulta da escala disponível nesta conversa.',
  hoteis: 'Pernoite · consulte os hotéis salvos no Histórico. Para selecionar uma estadia ou informar hotel e quarto, abra Hotéis no app. O link abre a versão web.',
  transporte: 'Transporte · consulte a saída para a próxima apresentação.',
  regulamentacao: 'Regulamentação · consulte os horários publicados e o fundamento da leitura disponível.',
  more: 'Mais · escolha uma consulta.', weather: 'Meteorologia · escolha o relatório.', wellness: 'Bem-estar · escolha uma consulta.',
};
const commands = new Set(['hoje', 'escala', 'amanha', 'proximo', 'saida', 'hospitais', 'farmacias', 'academias', 'rotina', 'informar_hotel', 'adicionar_quarto', 'historico_pernoites', 'configuracoes']);
const parameters = { radar: 'Digite o voo, por exemplo LA1234.', portao: 'Digite o voo, por exemplo LA1234.', metar: 'Digite o código ICAO do aeroporto, por exemplo SBGR.', taf: 'Digite o código ICAO do aeroporto, por exemplo SBGR.', atis: 'Digite o código ICAO do aeroporto, por exemplo SBGR.' };
const recoverableActions = new Set(['status', 'status_refresh', 'refresh', 'reset', 'conformidade', 'diarias', 'financeiro', 'finance_details', 'financeiro_details']);
const recoverable = action => typeof action === 'string' && (Object.hasOwn(pages, action) || recoverableActions.has(action) || commands.has(action) || Object.hasOwn(parameters, action));
const TTL = 15 * 60_000;
const MAX = 2000;
const foldMenuText = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\p{L}/]+/u, '').trim().toUpperCase();
// Public text aliases belong to the existing routers, independently of labels.
// Renaming a button must not turn a supported navigation intent into a flight
// or airport parameter while a guided question is active.
const navigationAliases = ['MENU', 'STATUS', 'REINICIAR', 'AJUDA', 'HELP', 'INICIO', 'VOLTAR AO MENU', 'CONFIGURACOES', 'MINHA ESCALA', 'HOTEIS', 'MEU PERNOITE'];
const navigationNames = new Set([...Object.values(pages).flat().map(([label]) => foldMenuText(label)), ...navigationAliases]);
const priorityNavigation = value => /^\/|\bEMERGENCIA\b|^SOS\b/.test(foldMenuText(value)) || navigationNames.has(foldMenuText(value));
export const hotelsUrl = 'https://crewcheck.online/?view=hotels';
export const financeUrl = 'https://crewcheck.online/?view=perdiem';
export function requestedWeatherAirport(text = '', interpret) {
  const value = String(text).trim();
  const argument = value.match(/^\/(?:metar|taf|atis)(?:@\w+)?\s+([a-z]{3,4})\b/i)?.[1];
  if (argument && argument.toUpperCase() !== 'RAW') return argument.toUpperCase();
  const named = value.match(/\b(?:metar|taf|atis)\b(?:\s+(?:de|do|da|em|para|no|na|aeroporto))*\s+([a-z]{3,4})\b/i)?.[1]?.toUpperCase();
  if (named && !['METAR', 'TAF', 'ATIS', 'QUAL', 'COMO', 'ONDE', 'QUEM', 'BASE', 'CASA', 'PARA', 'VOO', 'AERO', 'RAW'].includes(named)) return named;
  return interpret(value).airport || '';
}
export const missingFinanceReply = () => `Diárias · valores indisponíveis nesta conversa. Consulte os dados disponíveis no app: ${financeUrl}`;
const financialDetails = 'Os valores financeiros ainda não têm uma fonte autorizada integrada a esta conversa. A escala e os pernoites não permitem calcular valores, confirmar pagamento ou consultar o financeiro do navegador.';
export const missingComplianceReply = () => 'Revisão da escala · dados insuficientes\n\nNão há ocorrências verificáveis neste resumo. Faltam, por ocorrência, horários com origem confirmada, duração verificável e fundamento aplicável com artigo ou cláusula, documento e vigência. Não é possível confirmar limite aplicável ou irregularidade.\n\nSem a origem dos horários, também não posso apresentá-los como fatos publicados. A análise fundamentada ainda não está disponível nesta conversa.';
export function menuTemplate(page = 'home', fromStatus = false) {
  if (page === 'finance' || page === 'financeiro' || page === 'finance_details' || page === 'financeiro_details') {
    const general = page.startsWith('financeiro'), detail = page.endsWith('_details');
    return { inline_keyboard: [[{ text: '💰 Ver Diárias no app', url: financeUrl }],
      ...(!detail ? [[{ text: '🔎 Detalhes', callback_data: `cc_nav:entry:${general ? 'financeiro_details' : 'finance_details'}` }]] : []),
      [{ text: '↩️ Voltar', callback_data: `cc_nav:entry:${detail ? general ? 'financeiro' : 'diarias' : general ? 'more' : 'home'}` }, { text: '🏠 Início', callback_data: 'cc_nav:entry:home' }]] };
  }
  let items = pages[page] || pages.home;
  // Keep the foundation → summary step. Only the enclosing summary returns to Status.
  if (fromStatus && page !== 'duty_details') {
    items = items.filter(([label, action]) => label !== '↩️ Voltar' && action !== 'home');
    items.push(['↩️ Voltar', 'status'], ['🏠 Início', 'home']);
  }
  const rows = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2).map(([text, action]) => ({ text, callback_data: `cc_nav:entry:${action}` })));
  if (page === 'hoteis') rows.unshift([{ text: '🏨 Abrir Hotéis no app', url: hotelsUrl }]);
  return { inline_keyboard: rows };
}
export function menuGreeting(name = '') {
  const safe = String(name).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const first = safe.split(/\s+/)[0];
  const greeting = first && /\p{L}/u.test(first) && !/@|\d{4}/.test(first) ? `Olá, ${first}!` : 'Olá!';
  return `${greeting} Sou o CrewCierge, assistente do CrewCheck.\n\nEscolha uma opção abaixo. Você também pode escrever sua pergunta ou enviar a escala em PDF.`;
}

const safeStatusValue = (value, pattern) => {
  const valueText = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return pattern.test(valueText) ? valueText : '';
};
const iata = /^[A-Z]{3}$/;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const publishedStatusClock = (day, field) => day?.[`${field}Source`] === 'published' ? safeStatusValue(day[field], clockTime) : '';
const flightNumber = /^[A-Z0-9]{2,3}\d{2,5}$/;
const statusZone = 'America/Sao_Paulo';
const statusDay = new Intl.DateTimeFormat('sv-SE', { timeZone: statusZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const statusDateTitle = new Intl.DateTimeFormat('pt-BR', { timeZone: statusZone, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const dayLabel = new Intl.DateTimeFormat('pt-BR', { timeZone: statusZone, day: '2-digit', month: '2-digit', year: 'numeric' });
// A snapshot write can be a preference change. It never proves a roster sync.
function copyNote(updatedAt, now) {
  const updated = radarSourceEpoch(updatedAt);
  if (!Number.isFinite(updated) || updated > now) return 'Atualização da cópia indisponível.';
  return statusDay.format(updated) < statusDay.format(now)
    ? `Cópia de ${dayLabel.format(updated)} · pode estar desatualizada.`
    : 'Registro atualizado hoje · escala ativa não verificada.';
}

function gatePreview(leg, now) {
  const proof = leg?.radarEvidence;
  const observed = radarSourceEpoch(proof?.sourceObservedAt);
  const expires = radarSourceEpoch(proof?.validUntil);
  return {
    // Radar can update terminal in place. It isn't a published terminal after that.
    terminal: leg?.radarUpdatedAt || proof ? '' : safeStatusValue(leg?.terminal, /^(?:[A-Z]|(?:T(?:ERMINAL)?[ -]?)?\d{1,2}[A-Z]?)$/),
    gate: safeStatusValue(leg?.gate, /^(?:[A-Z]{0,2}\d{1,3}[A-Z]?)$/),
    oldRadar: expires < now || now - observed > RADAR_FIELD_FRESH_MS,
  };
}
function gateLine(data) {
  const gate = data.gate
    ? `Portão na escala: ${data.gate}${data.terminal ? ` · Terminal ${data.terminal.replace(/^T(?:ERMINAL)?[ -]?(?=\d)/, '')}` : ''} · Pode mudar`
    : 'Portão indisponível na escala.';
  return data.oldRadar ? gate + '\nRadar: observação antiga. Consulte Portão.' : gate;
}
const vacationCodes = new Set(['VC', 'FERIAS']);
const offCodes = new Set(['DO', 'DOF', 'DOP', 'DOPR', 'DR', 'FR', 'FOLGA']);
const codesOf = day => [day?.pairingCode, day?.type].map(foldMenuText);
const restKind = day => {
  if (!day || day.legs?.length) return null;
  const codes = codesOf(day);
  return codes.some(x => vacationCodes.has(x)) ? 'vacation' : codes.some(x => offCodes.has(x)) ? 'off' : null;
};
const restDate = day => {
  const s = typeof day?.date === 'string' ? day.date.trim() : '';
  const v = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const iso = v ? [v[3], v[2], v[1]].join('-') : /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  const midday = new Date(iso + 'T12:00:00Z');
  if (!iso || !Number.isFinite(midday.getTime()) || midday.toISOString().slice(0,10) !== iso) return '';
  return iso;
};
function nextStatusFromRest(records, now, restThrough) {
  const candidate = records.find(row => {
    if (!(row?.start instanceof Date) || !Number.isFinite(+row.start) || row.start <= now || statusDay.format(row.start) <= restThrough) return false;
    return !restKind(row.day) && !codesOf(row.day).includes('OFF');
  });
  if (!candidate) return { stage: 'unconfirmed' };
  const report = publishedStatusClock(candidate.day, 'dutyReport');
  // Missing, estimated or derived report times must not start a countdown.
  if (!report || report !== candidate.startTime || restDate(candidate.day) !== statusDay.format(candidate.start)) return { stage: 'unconfirmed' };
  const hours = (+candidate.start - +now) / 3_600_000;
  if (hours > 24) return { stage: 'later' };
  const leg = candidate.legs?.[0], routeOrigin = safeStatusValue(leg?.origin || candidate.day?.base, iata);
  const routeDestination = safeStatusValue(leg?.destination, iata);
  const number = safeStatusValue(typeof leg?.flightNumber === 'string' ? leg.flightNumber.replace(/\s+/g, '') : '', flightNumber);
  const availability = ['HSB','HSBE','ASB'].includes(candidate.code);
  const home = ['HSB','HSBE'].includes(candidate.code);
  const label = home ? 'Sobreaviso em casa' : candidate.code === 'ASB' ? 'Reserva' : number && routeOrigin && routeDestination
    ? [number, routeOrigin + ' → ' + routeDestination].join(' · ') : [number || 'Atividade na escala', routeOrigin].filter(Boolean).join(' · ');
  return {
    stage: hours <= 3 ? 'near' : 'preview',
    day: statusDateTitle.format(candidate.start), time: report, label, availability, home,
    ...(hours <= 3 && leg ? gatePreview(leg, now) : {}),
  };
}
function restStatus(roster, records, now, current) {
  if (!Array.isArray(roster.days) || !Number.isFinite(+now)) return null;
  if (current?.start <= now && current?.end >= now && !restKind(current.day)
    && ![current.code, ...codesOf(current.day)].includes('OFF')) return null;
  const today = statusDay.format(now);
  const rows = new Map();
  for (const row of roster.days.slice(0, 370)) {
    const key = restDate(row);
    if (!key) continue;
    const kind = restKind(row);
    if (!rows.has(key)) rows.set(key, kind);
    else if (rows.get(key) !== kind) rows.set(key, null);
  }
  const kind = rows.get(today);
  if (!kind) return null;
  let through = today;
  for (let cursor = new Date(today + 'T12:00:00Z');;) {
    cursor = new Date(+cursor + 86_400_000);
    const key = cursor.toISOString().slice(0, 10);
    if (rows.get(key) !== kind) break;
    through = key;
  }
  return {
    kind: 'rest', today: kind === 'vacation' ? 'Férias' : 'Folga',
    through: through !== today || kind === 'vacation' ? dayLabel.format(new Date(through + 'T12:00:00Z')) : '',
    next: nextStatusFromRest(records, now, through),
  };
}

export function telegramStatusFromRoster(profile, snapshot, now, { accessMatches, selectProgram, listPrograms }) {
  if (!snapshot?.roster || !accessMatches(profile, snapshot)) return null;
  const record = selectProgram(snapshot.roster, now);
  const rest = restStatus(snapshot.roster, listPrograms?.(snapshot.roster) || [], now, record);
  const note = copyNote(snapshot.updatedAt, now);
  if (rest) return { ...rest, note };
  if (!record) {
    const days = snapshot.roster.days;
    const today = statusDay.format(now);
    const past = Array.isArray(days) && days.length > 0 && days.every(day => {
      const key = restDate(day);
      return key && key < today;
    });
    return { kind: 'empty', note: past ? 'Escala antiga · só há datas anteriores a hoje.' : note };
  }
  // Never infer report time from departure time. An in-progress pairing may
  // contain a finished first leg, so do not present that leg as the next flight.
  const active = record.start <= now;
  const leg = !active ? record.legs?.[0] : null;
  const code = safeStatusValue(record.code, /^[A-Z0-9]{2,8}$/);
  const label = code === 'ASB' ? 'Reserva' : code === 'HSB' || code === 'HSBE' ? 'Sobreaviso em casa'
    : active ? 'Em programação' : 'Próxima programação';
  return {
    kind: 'record', label, note,
    showDutyReview: active && Array.isArray(record.legs) && record.legs.length > 0,
    flight: safeStatusValue(typeof leg?.flightNumber === 'string' ? leg.flightNumber.replace(/\s+/g, '') : '', flightNumber),
    origin: safeStatusValue(leg?.origin, iata),
    destination: safeStatusValue(leg?.destination, iata),
    ...gatePreview(leg, now),
    departure: safeStatusValue(leg?.departureTime, clockTime),
    report: code === 'HSB' || code === 'HSBE' ? '' : publishedStatusClock(record.day, 'dutyReport'),
    start: publishedStatusClock(record.day, 'dutyReport'), end: publishedStatusClock(record.day, 'dutyDebrief'),
    date: record.start instanceof Date && Number.isFinite(record.start.getTime())
      ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(record.start) : '',
  };
}
export function formatTelegramStatus(data) {
  const heading = ['📊 CrewCierge · Status', data?.note].filter(Boolean).join('\n');
  if (!data) return heading + '\nEscala indisponível nesta conversa.';
  if (data.kind === 'rest') {
    const lines = [heading, `Hoje: ${data.today} na escala${data.through ? ` · até ${data.through}` : ''}`];
    const next = data.next;
    if (next.stage === 'unconfirmed') lines.push('', 'Próxima programação: ainda não confirmada na escala disponível.');
    else if (next.stage !== 'later') {
      lines.push('', `Próxima programação: ${next.day} · ${next.time} (Brasília)`, next.label);
      if (next.stage === 'near' && !next.home) {
        if (next.gate !== undefined) lines.push(gateLine(next));
        lines.push('Saída Inteligente: consulte pelo botão Saída.', 'Pick-up: não confirmado.');
      }
    }
    return lines.join('\n');
  }
  if (data.kind === 'empty') return heading + '\nNenhuma programação encontrada na escala disponível. Isso não confirma folga.';
  const lines = [heading, [data.label, data.date].filter(Boolean).join(' · ')];
  if (data.flight && data.origin && data.destination) lines.push(`✈️ ${data.flight} · ${data.origin} → ${data.destination}`);
  if (data.report) lines.push(`🕒 Apresentação: ${data.report}${data.departure ? ` · Partida na escala: ${data.departure}` : ''}`);
  else if (data.departure) lines.push(`🕒 Partida na escala: ${data.departure}`);
  else if (data.label === 'Sobreaviso em casa' && data.start && data.end) lines.push(`🕒 ${data.start}–${data.end}`);
  if (data.label === 'Sobreaviso em casa') {
    lines.push('🚗 Saída Inteligente: não se aplica ao sobreaviso em casa.');
  } else if (data.label === 'Em programação') {
    if (data.showDutyReview) {
      if (data.end) lines.push(`Fim na escala: ${data.end}`);
      lines.push('⏱️ Limite de jornada: não verificado. Veja Regulamentação.');
    } else lines.push('🚪 Portão indisponível. Pick-up não confirmado.');
  } else {
    if (data.flight && data.origin && data.destination) lines.push('🚪 ' + gateLine(data));
    lines.push('🚗 Saída Inteligente: consulte pelo botão Saída.');
    lines.push('🏨 Pick-up: não confirmado.');
  }
  return lines.join('\n');
}

// All state is bounded, ephemeral and transport-scoped. Restart invalidates old
// buttons. Callback payloads contain no account, roster or airport identifiers.
export function createTelegramMenu(deps, now = Date.now) {
  const pilotActions = new Set(['status', 'status_refresh', 'reset']);
  const pilot = profile => Boolean(profile && deps.pilot?.(profile) === true);
  const unavailablePilot = 'Opção ainda em teste. Abra /ajuda para ver os comandos disponíveis.';
  const tickets = new Map();
  const flows = new Map();
  const migrated = new Map();
  const factsGuard = Symbol('facts-owner');
  const navigationGuard = Symbol('navigation-owner');
  const busy = new Set();
  const promptGuard = Symbol('prompt-owner');
  const owner = profile => profile?.linked === true && profile.channel === 'telegram' && profile.chatType === 'private' && /^[^@\s]+@[^@\s]+$/.test(profile.email || '') ? `${profile.email}|${profile.accessKeyHash || ''}` : '';
  const prune = map => { for (const [key, value] of map) if (now() - value.at > TTL) map.delete(key); while (map.size >= MAX) map.delete(map.keys().next().value); };
  async function identity(message) {
    if (message?.chat?.type !== 'private' || !message?.from?.id || String(message.from.id) !== String(message.chat.id)) return null;
    const profile = await deps.profile(message);
    return owner(profile) ? profile : null;
  }
  async function markup(chatId, extra = {}) {
    const { [factsGuard]: factsContext, [navigationGuard]: navigationContext, [promptGuard]: promptContext, ...transportExtra } = extra;
    const expectedFactsOwner = factsContext?.owner || navigationContext?.owner || promptContext?.owner;
    extra = transportExtra;
    // Upgrade only newly emitted markup from current trusted producers. Incoming
    // legacy payloads still have no ticket and remain rejected by callback().
    if (extra.reply_markup?.inline_keyboard) extra = { ...extra, reply_markup: { ...extra.reply_markup,
      inline_keyboard: extra.reply_markup.inline_keyboard.map(row => row.map(button => button.callback_data === 'cc_nav:menu'
        ? { ...button, callback_data: 'cc_nav:entry:home' } : button)),
    } };
    if (extra.reply_markup?.keyboard) migrated.delete(String(chatId));
    const buttons = extra.reply_markup?.inline_keyboard?.flat() || [];
    const navigation = buttons.some(button => button.callback_data?.startsWith('cc_nav:entry:'));
    const weather = buttons.some(button => button.callback_data?.startsWith('cc_weather:'));
    if (!navigation && !weather) return extra;
    let profile = null;
    try { profile = await identity({ chat: { id: chatId, type: 'private' }, from: { id: chatId } }); } catch {
      // Public weather controls do not require an account lookup to succeed.
      // Owner-guarded output below still fails closed.
    }
    if (expectedFactsOwner && owner(profile) !== expectedFactsOwner) return null;
    if (navigationContext?.pilot && !pilot(profile)) return null;
    if (promptContext && !currentPrompt(String(chatId), promptContext)) return null;
    if (!profile) {
      if (!navigation) return extra;
      if (!weather) return { ...extra, reply_markup: { remove_keyboard: true } };
      // Current weather keyboards mix public report controls with a private
      // Concierge return. Drop only that unavailable return, not the report UI.
      const inline_keyboard = extra.reply_markup.inline_keyboard
        .map(row => row.filter(button => !button.callback_data?.startsWith('cc_nav:')))
        .filter(row => row.length);
      return { ...extra, reply_markup: { ...extra.reply_markup, inline_keyboard } };
    }
    prune(migrated);
    const chat = String(chatId);
    if (migrated.get(chat)?.owner !== owner(profile)) {
      migrated.set(chat, { owner: owner(profile), at: now() });
      // Telegram permits one reply_markup kind per message. Remove the legacy
      // persistent reply keyboard in a separate transport call before inline UI.
      await deps.send(chatId, 'Escolha uma opção nos botões da conversa.', { reply_markup: { remove_keyboard: true } });
    }
    if (expectedFactsOwner) {
      const confirmed = await identity({ chat: { id: chatId, type: 'private' }, from: { id: chatId } });
      if (owner(confirmed) !== expectedFactsOwner || (navigationContext?.pilot && !pilot(confirmed))) return null;
    }
    if (!navigation) return extra;
    if (!pilot(profile)) extra = { ...extra, reply_markup: { ...extra.reply_markup,
      inline_keyboard: extra.reply_markup.inline_keyboard
        .map(row => row.filter(button => !pilotActions.has(button.callback_data?.split(':').at(-1)) || !button.callback_data?.startsWith('cc_nav:')))
        .filter(row => row.length),
    } };
    if (promptContext && !currentPrompt(chat, promptContext)) return null;
    prune(tickets);
    const token = randomBytes(12).toString('hex');
    const actions = new Set();
    const inline_keyboard = extra.reply_markup.inline_keyboard.map(row => row.map(button => {
      if (!button.callback_data?.startsWith('cc_nav:entry:')) return button;
      const action = button.callback_data.slice('cc_nav:entry:'.length);
      actions.add(action);
      return { ...button, callback_data: `cc_nav:v1:${token}:${action}` };
    }));
    tickets.set(token, { at: now(), chat: String(chatId), owner: owner(profile), actions,
      fromStatus: actions.has('status_refresh') || Boolean(navigationContext?.fromStatus || factsContext?.fromStatus || promptContext?.flow.fromStatus),
      factRevision: [...actions].some(action => action.startsWith('duty_')) ? factsContext?.signature : null,
      factPage: factsContext?.page || 0, navigation: navigationContext || null, prompt: promptContext || null });
    if (navigationContext) navigationContext.token = token;
    if (promptContext) promptContext.token = token;
    return { ...extra, reply_markup: { inline_keyboard } };
  }
  async function send(chat, text, page = 'home', profile = null, fromStatus = false) {
    await deps.send(chat, text, { ...(profile ? { [navigationGuard]: { owner: owner(profile), fromStatus } } : {}), reply_markup: menuTemplate(page, fromStatus) });
  }
  const messageId = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  async function stillOwner(profile, requirePilot = false) {
    const current = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    return current && owner(current) === owner(profile) && (!requirePilot || pilot(current));
  }
  async function clearMessage(profile, id) {
    if (!deps.clear || !messageId(id) || !await stillOwner(profile)) return;
    // Keep useful content; only the consumed controls are removed. Failure does
    // not restore a ticket, so a visible old button cannot repeat its action.
    try { await deps.clear(profile.chatId, id); } catch {}
  }
  function currentPrompt(chat, prompt) {
    return prompt.active && flows.get(chat) === prompt.flow && prompt.flow.prompt === prompt
      && now() - prompt.flow.at <= TTL;
  }
  function retirePrompt(prompt) {
    if (!prompt) return null;
    prompt.active = false;
    tickets.delete(prompt.token);
    if (prompt.flow.prompt === prompt) prompt.flow.prompt = null;
    return prompt;
  }
  function takeFlow(chat, flow) {
    if (!flow || flows.get(chat) !== flow) return null;
    flows.delete(chat); // Claim synchronously before cleanup or any producer.
    return retirePrompt(flow.prompt);
  }
  async function clearPrompt(profile, prompt) {
    if (prompt) await clearMessage(profile, prompt.id);
  }
  async function ask(profile, flow, text, previous = null) {
    const chat = String(profile.chatId);
    const prompt = { flow, owner: flow.owner, active: true, id: null, date: null, token: null };
    flow.prompt = prompt; // A replacement gets its own identity before any await.
    await clearPrompt(profile, previous);
    if (!currentPrompt(chat, prompt)) return;
    const delivered = await deps.send(profile.chatId, text, { [promptGuard]: prompt,
      reply_markup: { inline_keyboard: [
        [{ text: '✖️ Cancelar', callback_data: 'cc_nav:entry:cancel' }, { text: '♻️ Reiniciar', callback_data: 'cc_nav:entry:reset' }],
        ...(flow.fromStatus ? [[{ text: '↩️ Voltar', callback_data: 'cc_nav:entry:status' }]] : []),
      ] } });
    const result = delivered?.data?.result;
    prompt.id = messageId(result?.message_id);
    prompt.date = Number.isSafeInteger(result?.date) && result.date > 0 ? result.date : null;
    if (!currentPrompt(chat, prompt)) {
      retirePrompt(prompt);
      await clearPrompt(profile, prompt); // Late delivery cannot resurrect a flow.
    } else if (delivered?.ok !== true || !prompt.id || !prompt.date) {
      takeFlow(chat, flow);
      await clearPrompt(profile, prompt);
      if (await stillOwner(profile)) await send(chat, 'Não consegui abrir a pergunta agora. Escolha a consulta novamente.');
    }
  }
  async function navigation(profile, query, ticket, text, page, requirePilot = false) {
    const fromStatus = page !== 'status' && page !== 'home' && ticket.fromStatus;
    const context = { owner: owner(profile), text, messageId: null, token: null, pilot: requirePilot, fromStatus };
    const extra = { [navigationGuard]: context, reply_markup: menuTemplate(page, fromStatus) };
    const previous = ticket.navigation;
    if (deps.edit && messageId(query.message?.message_id) && previous?.messageId === messageId(query.message?.message_id)
      && previous?.text === query.message?.text && await stillOwner(profile, requirePilot)) {
      const decorated = await markup(profile.chatId, extra);
      if (!decorated) return;
      let result;
      try { result = await deps.edit(profile.chatId, previous.messageId, text, decorated); } catch {}
      if (result?.ok === true) { context.messageId = previous.messageId; return; }
      // An edit can fail after delivery. Retire its new token before the single
      // fallback; never leave two actionable versions of the same navigation.
      tickets.delete(context.token);
    }
    // The prompt was already retired and its exact message cleared in callback().
    if (!ticket.prompt) await clearMessage(profile, query.message?.message_id);
    if (!await stillOwner(profile, requirePilot)) return;
    const result = await deps.send(profile.chatId, text, extra);
    context.messageId = result?.ok === true ? messageId(result.data?.result?.message_id) : null;
    if (!context.messageId) tickets.delete(context.token);
  }
  async function statusText(profile) {
    if (!pilot(profile)) return null;
    let snapshot;
    try { snapshot = await deps.snapshot(profile); }
    catch { snapshot = null; } // Replace stale panel data even when the read fails.
    if (!await stillOwner(profile, true)) return null;
    return formatTelegramStatus(snapshot && deps.status?.(profile, snapshot, new Date(now())));
  }
  async function openStatus(profile) {
    const text = await statusText(profile);
    if (!text) return;
    const context = { owner: owner(profile), text, messageId: null, token: null, pilot: true };
    const delivered = await deps.send(profile.chatId, text, { [navigationGuard]: context, reply_markup: menuTemplate('status') });
    if (delivered?.ok === true) context.messageId = messageId(delivered.data?.result?.message_id);
    if (!context.messageId) tickets.delete(context.token);
  }
  async function showFacts(profile, detail = false, expected = null, page = 0, fromStatus = false) {
    if (!deps.facts) {
      await send(profile.chatId, missingComplianceReply(), fromStatus ? 'regulamentacao' : 'home', profile, fromStatus);
      return;
    }
    const current = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    if (!current || owner(current) !== owner(profile)) return;
    const latest = await deps.snapshot(current);
    const confirmed = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    if (!confirmed || owner(confirmed) !== owner(current)) return;
    let facts = deps.facts(current, latest, page);
    const changed = (detail && !expected) || (expected && expected !== facts.signature);
    if (changed) facts = deps.facts(current, latest, 0);
    const replyMarkup = menuTemplate(!facts.signature ? 'regulamentacao' : detail && !changed ? 'duty_details' : 'duty', fromStatus);
    if (facts.signature && (!detail || changed) && facts.pageCount > 1) {
      const row = [];
      if (facts.page > 0) row.push({ text: '◀️ Anterior', callback_data: 'cc_nav:entry:duty_prev' });
      if (facts.page + 1 < facts.pageCount) row.push({ text: '▶️ Próxima página', callback_data: 'cc_nav:entry:duty_next' });
      replyMarkup.inline_keyboard.unshift(row);
    }
    await deps.send(profile.chatId, (changed ? 'O snapshot mudou ou não está mais disponível. Consulte esta nova leitura.\n\n' : '') + (detail && !changed ? facts.basis : facts.summary), {
      [factsGuard]: { owner: owner(current), fromStatus, signature: facts.signature, page: facts.page || 0 }, reply_markup: replyMarkup,
    });
  }
  async function execute(action, profile, arg = '', fromStatus = false) {
    const snapshot = await deps.snapshot(profile);
    if (!await stillOwner(profile)) return;
    // Dispatch directly to the existing producer, never fabricate a user update.
    const reply = await deps.reply(`/${action}${arg ? ` ${arg}` : ''}`, profile, snapshot);
    if (!await stillOwner(profile)) return;
    const guarded = { [navigationGuard]: { owner: owner(profile) } };
    if (action === 'configuracoes') {
      await deps.send(profile.chatId, reply, { ...guarded, reply_markup: deps.settingsKeyboard });
    } else if (action === 'metar' || action === 'taf') {
      await deps.send(profile.chatId, reply, { ...guarded, reply_markup: deps.weatherKeyboard(arg, action) });
    } else {
      await send(profile.chatId, reply, action === 'historico_pernoites' || action === 'informar_hotel' || action === 'adicionar_quarto' ? 'hoteis' : action === 'saida' ? 'transporte' : ['hospitais', 'farmacias', 'academias', 'rotina'].includes(action) ? 'wellness' : action === 'atis' ? 'weather' : 'programacao', profile, fromStatus);
    }
    if (action === 'atis' && await stillOwner(profile)) await deps.voice(profile.chatId, reply, '', snapshot);
  }
  async function callback(update = {}) {
    const query = update.callback_query;
    if (!String(query?.data || '').startsWith('cc_nav:')) return false;
    const profile = await identity({ ...query.message, from: query.from });
    if (!profile) { await deps.answer(query.id, 'Este menu não está disponível nesta conversa.'); return true; }
    prune(tickets); prune(flows);
    const [, version, token, action] = String(query.data).split(':');
    // Tickets live in memory, are single-use and expire after TTL or a restart.
    // A visible button without a ticket is still a request from the verified
    // owner of this private chat: recover it when the action is a read-only
    // navigation or query, so old menus keep working. Cancel, emergency, fact
    // pagination and guided questions stay bound to their original ticket.
    if (pilotActions.has(action) && !pilot(profile)) {
      await deps.answer(query.id, unavailablePilot);
      return true;
    }
    const ticket = tickets.get(token) || (version === 'v1' && /^[0-9a-f]{24}$/.test(token || '') && recoverable(action)
      ? { at: now(), chat: String(profile.chatId), owner: owner(profile), actions: new Set([action]),
        factRevision: null, factPage: 0, navigation: null, prompt: null, recovered: true } : null);
    if (version !== 'v1' || !ticket || ticket.chat !== String(profile.chatId) || ticket.owner !== owner(profile) || !ticket.actions.has(action)) {
      await deps.answer(query.id, pilot(profile) ? 'Este menu expirou. Use Menu → Reiniciar consulta ou escreva /reiniciar.' : 'Este menu expirou. Abra /ajuda para continuar.');
      return true;
    }
    // For a recovered read-only request, use the original keyboard only to
    // choose the return destination. Never trust it for access or roster data.
    if (ticket.recovered && pilot(profile)) {
      const rows = query.message?.reply_markup?.inline_keyboard;
      ticket.fromStatus = Array.isArray(rows) && rows.some(row => Array.isArray(row)
        && row.some(button => button?.callback_data === `cc_nav:v1:${token}:status_refresh`));
    }
    // A recovered old button never interrupts a pending guided question; only
    // Reiniciar, the escape hatch, may replace it.
    if (ticket.recovered && action !== 'reset' && flows.get(String(profile.chatId))?.prompt?.active) {
      await deps.answer(query.id, 'Responda à pergunta atual ou toque em Cancelar.');
      return true;
    }
    if (ticket.prompt && currentPrompt(String(profile.chatId), ticket.prompt) && ticket.prompt.id === null) {
      await deps.answer(query.id, 'Aguarde a pergunta terminar de abrir e tente novamente.');
      return true;
    }
    if (ticket.prompt && (!currentPrompt(String(profile.chatId), ticket.prompt)
      || ticket.prompt.id !== messageId(query.message?.message_id))) {
      tickets.delete(token);
      await deps.answer(query.id, 'Esta pergunta expirou ou foi substituída. Use a pergunta atual.');
      return true;
    }
    const key = `${profile.chatId}:${messageId(query.message?.message_id) || token}`;
    if (busy.has(key)) { await deps.answer(query.id, 'Aguarde a navegação terminar e tente novamente.'); return true; }
    if (!ticket.recovered) tickets.delete(token); // Claim before any asynchronous transport or producer.
    busy.add(key);
    const chat = String(profile.chatId);
    const retired = takeFlow(chat, flows.get(chat));
    try {
      await deps.answer(query.id, '');
      await clearPrompt(profile, retired);
      if (!await stillOwner(profile)) return true;
      if (action === 'reset') {
        await navigation(profile, query, ticket, `Consulta reiniciada.\n\n${menuGreeting()}`, 'home', true);
        return true;
      }
      if (ticket.prompt && action === 'cancel') {
        await navigation(profile, query, ticket, 'Consulta cancelada.', 'home');
        return true;
      }
      if (action === 'status' || action === 'status_refresh') {
        const panel = await statusText(profile);
        if (panel) await navigation(profile, query, ticket, panel, 'status', true);
        return true;
      }
      if (pages[action]) {
        let text = action === 'home' ? menuGreeting() : pageText[action] || 'Escolha uma opção:';
        if (action === 'hoteis' && ticket.fromStatus) text += '\nPick-up não confirmado. Confira a reserva na fonte operacional.';
        await navigation(profile, query, ticket, text, action);
        return true;
      }
      if (action === 'refresh') {
        // Reread only the existing conversation snapshot. This does not sync the
        // browser, import a roster or start a provider/reminder/financial job.
        await deps.snapshot(profile);
        if (await stillOwner(profile)) await navigation(profile, query, ticket, `Menu atualizado.\n\n${menuGreeting()}`, 'home');
        return true;
      }
      if (['diarias', 'financeiro', 'finance_details', 'financeiro_details'].includes(action)) {
        const detail = action.endsWith('_details');
        await navigation(profile, query, ticket, detail ? financialDetails : action === 'financeiro' ? 'Financeiro · dados indisponíveis nesta conversa. Consulte os dados disponíveis no app.' : missingFinanceReply(), action === 'diarias' ? 'finance' : action);
        return true;
      }
      await clearMessage(profile, query.message?.message_id);
      if (!await stillOwner(profile)) return true;
      const { fromStatus } = ticket;
      if (action === 'conformidade') {
        await showFacts(profile, false, null, 0, fromStatus);
      } else if (['duty_basis', 'duty_summary', 'duty_next', 'duty_prev'].includes(action)) {
        const page = ticket.factPage + (action === 'duty_next' ? 1 : action === 'duty_prev' ? -1 : 0);
        await showFacts(profile, action === 'duty_basis', ticket.factRevision, page, fromStatus);
      } else if (parameters[action]) {
        const flow = { owner: owner(profile), action, fromStatus, at: now(), prompt: null };
        flows.set(chat, flow);
        await ask(profile, flow, `${parameters[action]}\nOu toque em Cancelar.`);
      } else if (action === 'emergencia') await deps.emergency(query);
      else if (commands.has(action)) await execute(action, profile, '', fromStatus);
      return true;
    } finally { busy.delete(key); }
  }
  async function text(message = {}) {
    const chat = String(message.chat?.id || '');
    const factText = String(message.text || '').trim();
    if (/^(?:\/(?:status|reiniciar)(?:@\w+)?|status|reiniciar)$/i.test(factText)) {
      const profile = await identity(message);
      if (!profile) return false;
      if (!pilot(profile)) {
        if (await stillOwner(profile)) await send(profile.chatId, unavailablePilot, 'home', profile);
        return true;
      }
      await clearPrompt(profile, takeFlow(chat, flows.get(chat)));
      if (/reiniciar/i.test(factText.split('@')[0])) {
        if (await stillOwner(profile, true)) await deps.send(profile.chatId, 'Consulta reiniciada.\n\n' + menuGreeting(), {
          [navigationGuard]: { owner: owner(profile), pilot: true }, reply_markup: menuTemplate(),
        });
      } else {
        await openStatus(profile);
      }
      return true;
    }
    if (deps.facts && (/^\/conformidade(?:@\w+)?(?:\s|$)/i.test(factText)
      || (!factText.startsWith('/') && /\b(?:rbac|act|irregularidade|conformidade)\b|^revisar escala$/i.test(factText)))) {
      const profile = await identity(message);
      if (!profile) return true;
      const retired = takeFlow(chat, flows.get(chat));
      await clearPrompt(profile, retired);
      await showFacts(profile);
      return true;
    }
    const flow = flows.get(chat);
    if (!flow || !message.text) return false;
    const profile = await identity(message);
    if (!profile) {
      if (message.chat?.type === 'private' && message.from?.id && String(message.from.id) === chat) takeFlow(chat, flow);
      return false;
    }
    if (owner(profile) !== flow.owner) { takeFlow(chat, flow); return false; }
    const value = String(message.text).trim().toUpperCase();
    const plain = foldMenuText(value);
    // Priority intents belong to the existing downstream routers even when the
    // user replied to another message. Only parameter answers/cancel are scoped
    // by prompt correlation; never swallow an emergency or navigation request.
    if (priorityNavigation(value) && !/^(CANCELAR|\/CANCELAR)$/.test(plain)) {
      const retired = takeFlow(chat, flow); await clearPrompt(profile, retired); return false;
    }
    if (flows.get(chat) !== flow) return true;
    const prompt = flow.prompt;
    if (message.reply_to_message && message.reply_to_message.message_id !== prompt?.id) return true;
    const followsPrompt = prompt && prompt.id !== null && Number.isSafeInteger(message.message_id)
      && Number.isSafeInteger(message.date) && message.message_id > prompt.id && message.date >= prompt.date;
    if (/^(CANCELAR|\/CANCELAR)$/.test(plain)) {
      if (!followsPrompt) return true;
      const retired = takeFlow(chat, flow); await clearPrompt(profile, retired);
      if (await stillOwner(profile)) await send(chat, 'Consulta cancelada.');
      return true;
    }
    if (now() - flow.at > TTL) {
      const retired = takeFlow(chat, flow); await clearPrompt(profile, retired);
      if (await stillOwner(profile)) await send(chat, 'Esta consulta expirou. Escolha uma opção novamente.');
      return true;
    }
    if (!followsPrompt) return true;
    const valid = ['radar', 'portao'].includes(flow.action) ? /^(LA|JJ|G3|AD|AZU|LAN|TAM)\s?\d{2,5}$/.test(value) : /^[A-Z]{4}$/.test(value);
    if (!valid) {
      const retired = retirePrompt(prompt);
      await ask(profile, flow, `${parameters[flow.action]}\nPara sair, escreva Cancelar.`, retired);
      return true;
    }
    const retired = takeFlow(chat, flow); // Duplicate input cannot claim this prompt twice.
    await clearPrompt(profile, retired);
    if (!await stillOwner(profile)) return true;
    await execute(flow.action, profile, value, flow.fromStatus);
    return true;
  }
  async function interrupt(message = {}) {
    const chat = String(message.chat?.id || '');
    const flow = flows.get(chat);
    if (!flow || !priorityNavigation(message.text) || /^\/?CANCELAR$/.test(foldMenuText(message.text))) return false;
    const profile = await identity(message);
    if (!profile || flow.owner !== owner(profile) || flows.get(chat) !== flow) return false;
    const retired = takeFlow(chat, flow);
    await clearPrompt(profile, retired);
    return true;
  }
  return { markup, callback, text, interrupt };
}
