import { createHash, randomBytes } from 'node:crypto';
import { replyToRestQuestion, restFaq } from './rest-questions.mjs';
import { conciergeFlightChoices, publicFlightSearchUrl, parseManualFlightQuery, matchManualFlightQuery } from '../../shared/concierge-flight-query.mjs';

const pages = {
  // Two-column Telegram dashboard: operational choices first, settings last.
  home: [['📊 Status', 'status'], ['🚪 Portão', 'portao'], ['📅 Programação', 'programacao'], ['📡 Radar', 'radar'], ['⏭️ Próxima', 'proximo'], ['🚗 Saída', 'saida'], ['🏨 Pernoite', 'hoteis'], ['🌤️ Meteorologia', 'weather'], ['📖 Regulamentação', 'regulamentacao'], ['🧾 Diárias', 'diarias'], ['💰 Financeiro', 'financeiro'], ['🌿 Bem-estar', 'wellness'], ['🗓️ Rotina', 'rotina'], ['🔄 Atualizar', 'refresh'], ['➕ Mais', 'more'], ['🚨 Emergência', 'emergencia']],
  portao: [['🔎 Digitar outro voo', 'gate_manual'], ['✈️ Voos da escala', 'portao'], ['🏠 Início', 'home']],
  status: [['📅 Escala', 'escala'], ['🚪 Portão', 'portao'], ['🚗 Saída', 'saida'], ['🏨 Pernoite', 'hoteis'], ['📖 Regulamentação', 'conformidade'], ['🗓️ Rotina', 'rotina'], ['🌤️ Meteorologia', 'weather'], ['➕ Mais', 'home'], ['🔄 Atualizar', 'status_refresh'], ['♻️ Reiniciar', 'reset']],
  programacao: [['📅 Hoje', 'hoje'], ['📆 Amanhã', 'amanha'], ['⏭️ Próxima', 'proximo'], ['✈️ Escala', 'escala'], ['📡 Radar', 'radar'], ['🚪 Portão', 'portao'], ['🏠 Início', 'home']],
  transporte: [['🚗 Saída', 'saida'], ['🏠 Início', 'home']],
  regulamentacao: [['📋 Revisar escala', 'conformidade'], ['💬 Dúvidas de repouso', 'rest_faq'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  more: [['🌤️ Meteorologia', 'weather'], ['🌿 Bem-estar', 'wellness'], ['📖 Regulamentação', 'regulamentacao'], ['💰 Financeiro', 'financeiro'], ['🔄 Atualizar', 'refresh'], ['🏠 Início', 'home']],
  weather: [['🌤️ METAR', 'metar'], ['🌤️ TAF', 'taf'], ['📻 ATIS', 'atis'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  wellness: [['🏥 Hospitais', 'hospitais'], ['💊 Farmácias', 'farmacias'], ['🏋️ Academias', 'academias'], ['🗓️ Rotina', 'rotina'], ['↩️ Voltar', 'more'], ['🏠 Início', 'home']],
  hoteis: [['🕘 Histórico', 'historico_pernoites'], ['📝 Hotel no app', 'informar_hotel'], ['🛏️ Quarto no app', 'adicionar_quarto'], ['🏠 Início', 'home']],
  duty: [['📖 Fundamento', 'duty_basis'], ['↩️ Voltar', 'regulamentacao'], ['🏠 Início', 'home']],
  duty_details: [['↩️ Voltar', 'duty_summary'], ['🏠 Início', 'home']],
};
const pageText = {
  portao: 'Portões · escolha um voo da escala de hoje ou digite outro voo.',
  programacao: 'Programação · escolha uma consulta da escala disponível nesta conversa.',
  hoteis: 'Pernoite · consulte os hotéis salvos no Histórico. Para selecionar uma estadia ou informar hotel e quarto, abra Hotéis no app. O link abre a versão web.',
  transporte: 'Transporte · consulte a saída para a próxima apresentação.',
  regulamentacao: 'Regulamentação · consulte os horários publicados e o fundamento da leitura disponível.',
  more: 'Mais · escolha uma consulta.', weather: 'Meteorologia · escolha o relatório.', wellness: 'Bem-estar · escolha uma consulta.',
};
const commands = new Set(['hoje', 'escala', 'amanha', 'proximo', 'saida', 'hospitais', 'farmacias', 'academias', 'rotina', 'informar_hotel', 'adicionar_quarto', 'historico_pernoites', 'configuracoes']);
const parameters = { radar: 'Digite o voo, por exemplo LA1234.', gate_manual: 'Digite o voo, por exemplo LA1234. Se quiser, inclua origem e data: LA1234 JPA 27/12 (inclua o ano para consultar pela escala).', metar: 'Digite o código ICAO do aeroporto, por exemplo SBGR.', taf: 'Digite o código ICAO do aeroporto, por exemplo SBGR.', atis: 'Digite o código ICAO do aeroporto, por exemplo SBGR.' };
const recoverableActions = new Set(['status', 'status_refresh', 'refresh', 'reset', 'conformidade', 'diarias', 'financeiro', 'finance_details', 'financeiro_details']);
const recoverable = action => typeof action === 'string' && (Object.hasOwn(pages, action) || recoverableActions.has(action) || commands.has(action) || (Object.hasOwn(parameters, action) && action !== 'gate_manual'));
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
export function menuTemplate(page = 'home') {
  if (page === 'finance' || page === 'financeiro' || page === 'finance_details' || page === 'financeiro_details') {
    const general = page.startsWith('financeiro'), detail = page.endsWith('_details');
    return { inline_keyboard: [[{ text: '💰 Ver Diárias no app', url: financeUrl }],
      ...(!detail ? [[{ text: '🔎 Detalhes', callback_data: `cc_nav:entry:${general ? 'financeiro_details' : 'finance_details'}` }]] : []),
      [{ text: '↩️ Voltar', callback_data: `cc_nav:entry:${detail ? general ? 'financeiro' : 'diarias' : general ? 'more' : 'home'}` }, { text: '🏠 Início', callback_data: 'cc_nav:entry:home' }]] };
  }
  const items = pages[page] || pages.home;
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
    gate: hours <= 3 ? safeStatusValue(leg?.gate, /^(?:[A-Z]{0,2}\d{1,3}[A-Z]?)$/) : '',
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
  if (rest) return rest;
  if (!record) return { kind: 'empty' };
  // Never infer report time from departure time. An in-progress pairing may
  // contain a finished first leg, so do not present that leg as the next flight.
  const active = record.start <= now;
  const leg = !active ? record.legs?.[0] : null;
  const code = safeStatusValue(record.code, /^[A-Z0-9]{2,8}$/);
  const label = code === 'ASB' ? 'Reserva' : code === 'HSB' || code === 'HSBE' ? 'Sobreaviso em casa'
    : active ? 'Em programação' : 'Próxima programação';
  return {
    kind: 'record', label,
    showDutyReview: active && Array.isArray(record.legs) && record.legs.length > 0,
    flight: safeStatusValue(typeof leg?.flightNumber === 'string' ? leg.flightNumber.replace(/\s+/g, '') : '', flightNumber),
    origin: safeStatusValue(leg?.origin, iata),
    destination: safeStatusValue(leg?.destination, iata),
    // Roster hints are not provider observations and must never claim live status.
    gate: safeStatusValue(leg?.gate, /^(?:[A-Z]{0,2}\d{1,3}[A-Z]?)$/),
    terminal: safeStatusValue(leg?.terminal, /^(?:[A-Z]|(?:T(?:ERMINAL)?[ -]?)?\d{1,2}[A-Z]?)$/),
    departure: safeStatusValue(leg?.departureTime, clockTime),
    report: code === 'HSB' || code === 'HSBE' ? '' : publishedStatusClock(record.day, 'dutyReport'),
    start: publishedStatusClock(record.day, 'dutyReport'), end: publishedStatusClock(record.day, 'dutyDebrief'),
    date: record.start instanceof Date && Number.isFinite(record.start.getTime())
      ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(record.start) : '',
  };
}
export function telegramGateChoices(profile, snapshot, now, { accessMatches, canonicalEvents }) {
  if (!snapshot?.roster || !accessMatches(profile, snapshot)) return [];
  return conciergeFlightChoices(snapshot.roster, canonicalEvents(snapshot.roster), +now);
}
export { publicFlightSearchUrl };
function gateMenuMarkup(choices = []) {
  const rows = choices.map((choice,i) => [{text: '✈️ '+choice.flight+' · '+choice.origin+'→'+choice.destination,
    callback_data:'cc_nav:entry:gate_'+i}]);
  return {inline_keyboard:[...rows, ...menuTemplate('portao').inline_keyboard]};
}
export function formatTelegramStatus(data) {
  const heading = '📊 CrewCierge · Status';
  if (!data) return heading + '\nEscala indisponível nesta conversa.';
  if (data.kind === 'rest') {
    const lines = [heading, `Hoje: ${data.today} na escala${data.through ? ` · até ${data.through}` : ''}`];
    const next = data.next;
    if (next.stage === 'unconfirmed') lines.push('', 'Próxima programação: ainda não confirmada na escala disponível.');
    else if (next.stage !== 'later') {
      lines.push('', `Próxima programação: ${next.day} · ${next.time} (Brasília)`, next.label);
      if (next.stage === 'near' && !next.home) {
        if (next.gate) lines.push(`Portão na escala: ${next.gate} · Pode mudar`);
        lines.push('Saída e pick-up: consulte pelos botões.');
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
    } else lines.push('🚪 Portão e pick-up: consulte pelos botões.');
  } else {
    if (data.flight && data.origin && data.destination) lines.push(data.gate
      ? `🚪 Portão na escala: ${data.gate}${data.terminal ? ` · Terminal ${data.terminal.replace(/^T(?:ERMINAL)?[ -]?(?=\d)/, '')}` : ''} · Pode mudar`
      : '🚪 Portão: consulte o Radar pelo botão Portão.');
    lines.push('🚗 Saída Inteligente: consulte pelo botão Saída.');
    lines.push('🏨 Pick-up: consulte pelo botão Pernoite.');
  }
  return lines.join('\n');
}

// All state is bounded, ephemeral and transport-scoped. Restart invalidates old
// buttons. Callback payloads contain no account, roster or airport identifiers.
export function createTelegramMenu(deps, now = Date.now) {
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
      if (owner(confirmed) !== expectedFactsOwner) return null;
    }
    if (!navigation) return extra;
    // Status on the home menu is private, and must match the saved copy at delivery.
    if (navigationContext?.homeProof) {
      const latest = await homePanel(profile);
      const expected = navigationContext.homeProof;
      if (!latest || latest.revision !== expected.revision || latest.text !== expected.text) return null;
    }
    if (navigationContext?.gateProof) {
      const latest = await gatePanel(profile);
      if (!latest || latest.revision !== navigationContext.gateProof.revision) return null;
    }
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
      factRevision: [...actions].some(action => action.startsWith('duty_')) ? factsContext?.signature : null,
      factPage: factsContext?.page || 0, navigation: navigationContext || null, prompt: promptContext || null });
    if (navigationContext) navigationContext.token = token;
    if (promptContext) promptContext.token = token;
    return { ...extra, reply_markup: { inline_keyboard } };
  }
  async function send(chat, text, page = 'home', profile = null) {
    await deps.send(chat, text, { ...(profile ? { [navigationGuard]: { owner: owner(profile) } } : {}), reply_markup: menuTemplate(page) });
  }
  const messageId = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  async function stillOwner(profile) {
    const current = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    return current && owner(current) === owner(profile);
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
      reply_markup: { inline_keyboard: [[{ text: '✖️ Cancelar', callback_data: 'cc_nav:entry:cancel' }, { text: '♻️ Reiniciar', callback_data: 'cc_nav:entry:reset' }]] } });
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
  async function navigation(profile, query, ticket, text, page, homeProof = null, gateProof = null) {
    const context = { owner: owner(profile), text, messageId: null, token: null, homeProof, gateProof };
    const extra = { [navigationGuard]: context, reply_markup: gateProof ? gateMenuMarkup(gateProof.choices) : menuTemplate(page) };
    const previous = ticket.navigation;
    if (deps.edit && messageId(query.message?.message_id) && previous?.messageId === messageId(query.message?.message_id)
      && previous?.text === query.message?.text && await stillOwner(profile)) {
      const decorated = await markup(profile.chatId, extra);
      if (!decorated) return;
      let result;
      try { result = await deps.edit(profile.chatId, previous.messageId, text, decorated); } catch {}
      if (result?.ok === true) { context.messageId = previous.messageId; return; }
      // An edit can fail after delivery. Retire its new token before the single
      // fallback; never leave two actionable versions of the same navigation.
      tickets.delete(context.token);
    }
    await clearMessage(profile, query.message?.message_id);
    if (!await stillOwner(profile)) return;
    const result = await deps.send(profile.chatId, text, extra);
    context.messageId = result?.ok === true ? messageId(result.data?.result?.message_id) : null;
    if (!context.messageId) tickets.delete(context.token);
  }
  async function statusText(profile) {
    const snapshot = await deps.snapshot(profile);
    if (!await stillOwner(profile)) return null;
    return formatTelegramStatus(deps.status?.(profile, snapshot, new Date(now())));
  }
  async function homePanel(profile) {
    // The existing status producer is the only source. No sync, import or paid query.
    let snapshot = null;
    try { snapshot = await deps.snapshot(profile); } catch {}
    const current = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    if (!current || owner(current) !== owner(profile) || String(current.chatId) !== String(profile.chatId)) return null;
    // A legacy or foreign cached body without the verified owner is not authority
    // for a private home summary. The normal menu is still navigable.
    const owned = snapshot && typeof snapshot.email === 'string'
      && snapshot.email.trim().toLowerCase() === profile.email.trim().toLowerCase()
      && (!snapshot.chatId || String(snapshot.chatId) === String(profile.chatId));
    let data = null, revision = 'unavailable';
    if (owned) {
      try {
        data = deps.status?.(profile, snapshot, new Date(now())) || null;
        revision = createHash('sha256').update(JSON.stringify([
          snapshot.updatedAt ?? null, snapshot.accountPublication ?? null, snapshot.roster ?? null,
        ])).digest('hex');
      } catch { data = null; revision = 'unavailable'; }
    }
    const text = formatTelegramStatus(data) + (data ? '\nFonte: escala disponível no Concierge.' : '') + '\n\nUse os botões para consultar detalhes.';
    return { text, revision };
  }
  async function openHome(profile) {
    const panel = await homePanel(profile);
    if (!panel) return;
    const context = { owner: owner(profile), text: panel.text, messageId: null, token: null, homeProof: panel };
    const delivered = await deps.send(profile.chatId, panel.text, { [navigationGuard]: context, reply_markup: menuTemplate('home') });
    if (delivered?.ok === true) context.messageId = messageId(delivered.data?.result?.message_id);
    if (!context.messageId) tickets.delete(context.token);
  }
  async function gatePanel(profile) {
    let snapshot = null;
    try { snapshot = await deps.snapshot(profile); } catch {}
    if (!await stillOwner(profile)) return null;
    const owned = snapshot && typeof snapshot.email === 'string'
      && snapshot.email.trim().toLowerCase() === profile.email.trim().toLowerCase()
      && (!snapshot.chatId || String(snapshot.chatId) === String(profile.chatId));
    let choices = [];
    try { if (owned) choices = deps.gateChoices?.(profile, snapshot, new Date(now())) || []; } catch {}
    const revision = createHash('sha256').update(JSON.stringify([owned ? snapshot.updatedAt ?? null : null, owned ? snapshot.accountPublication ?? null : null, owned ? snapshot.roster ?? null : null, choices])).digest('hex');
    const text = ['🚪 CrewCierge · Portões','VOOS DA ESCALA · HOJE',
      choices.length ? 'Escolha um voo para consultar. Os dados da escala podem mudar.' : 'Nenhum voo de hoje com ocorrência confirmada na cópia disponível.',
      ...choices.map(x=>x.flight+' · '+x.origin+' → '+x.destination+(x.gate?' · Portão na escala '+x.gate:'')),
      '', 'Outro voo? Digite o número e, se souber, a origem e a data. Fora da escala, a consulta pública é uma alternativa sem consumir a franquia.'].join('\n');
    return { text, choices, revision, snapshot:owned ? snapshot : null };
  }
  async function openGate(profile, query = null, ticket = null) {
    const panel = await gatePanel(profile);
    if (!panel) return;
    const {snapshot, ...proof} = panel;
    if (query) return navigation(profile, query, ticket, panel.text, 'portao', null, proof);
    const context = {owner:owner(profile), text:panel.text, messageId:null, token:null, gateProof:proof};
    const result = await deps.send(profile.chatId, panel.text, {[navigationGuard]:context, reply_markup:gateMenuMarkup(panel.choices)});
    context.messageId = result?.ok===true ? messageId(result.data?.result?.message_id) : null;
    if (!context.messageId) tickets.delete(context.token);
  }
  async function lookupGate(profile, flight, expected = null) {
    const panel = await gatePanel(profile);
    if (!panel) return;
    if (expected && expected.revision !== panel.revision) return openGate(profile);
    const query = parseManualFlightQuery(flight);
    if (!query) return;
    const choice = matchManualFlightQuery(query, panel.choices);
    if (choice && panel.snapshot) {
      const reply = await deps.reply('/portao ' + [choice.flight,query.origin,query.dateText].filter(Boolean).join(' '), profile, panel.snapshot);
      if (await stillOwner(profile)) await send(profile.chatId, reply, 'portao', profile);
      return;
    }
    const url = query.url;
    if (!await stillOwner(profile)) return;
    const hint = query.dateText && !query.departureDate ? ' Informe o ano para identificar a data completa.' : (!query.origin || !query.dateText) ? ' Se souber, informe a origem e a data completa.' : '';
    await deps.send(profile.chatId, '🔎 '+query.label+' · Consulta pública\nPortão não confirmado aqui. Não há uma ocorrência única confirmada para consultar no Radar da sua escala hoje.'+hint+' Confira com a companhia ou aeroporto.', {
      [navigationGuard]:{owner:owner(profile)}, reply_markup:{inline_keyboard:[
        [{text:'🌐 Consultar voo',url}], ...menuTemplate('portao').inline_keyboard,
      ]},
    });
  }
  async function openStatus(profile) {
    const text = await statusText(profile);
    if (!text) return;
    const context = { owner: owner(profile), text, messageId: null, token: null };
    const delivered = await deps.send(profile.chatId, text, { [navigationGuard]: context, reply_markup: menuTemplate('status') });
    if (delivered?.ok === true) context.messageId = messageId(delivered.data?.result?.message_id);
    if (!context.messageId) tickets.delete(context.token);
  }
  async function showFacts(profile, detail = false, expected = null, page = 0) {
    if (!deps.facts) { await send(profile.chatId, missingComplianceReply()); return; }
    const current = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    if (!current || owner(current) !== owner(profile)) return;
    const latest = await deps.snapshot(current);
    const confirmed = await identity({ chat: { id: profile.chatId, type: 'private' }, from: { id: profile.chatId } });
    if (!confirmed || owner(confirmed) !== owner(current)) return;
    let facts = deps.facts(current, latest, page);
    const changed = (detail && !expected) || (expected && expected !== facts.signature);
    if (changed) facts = deps.facts(current, latest, 0);
    const replyMarkup = menuTemplate(!facts.signature ? 'regulamentacao' : detail && !changed ? 'duty_details' : 'duty');
    if (facts.signature && (!detail || changed) && facts.pageCount > 1) {
      const row = [];
      if (facts.page > 0) row.push({ text: '◀️ Anterior', callback_data: 'cc_nav:entry:duty_prev' });
      if (facts.page + 1 < facts.pageCount) row.push({ text: '▶️ Próxima página', callback_data: 'cc_nav:entry:duty_next' });
      replyMarkup.inline_keyboard.unshift(row);
    }
    await deps.send(profile.chatId, (changed ? 'O snapshot mudou ou não está mais disponível. Consulte esta nova leitura.\n\n' : '') + (detail && !changed ? facts.basis : facts.summary), {
      [factsGuard]: { owner: owner(current), signature: facts.signature, page: facts.page || 0 }, reply_markup: replyMarkup,
    });
  }
  async function execute(action, profile, arg = '') {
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
      await send(profile.chatId, reply, action === 'historico_pernoites' || action === 'informar_hotel' || action === 'adicionar_quarto' ? 'hoteis' : action === 'saida' ? 'transporte' : ['hospitais', 'farmacias', 'academias', 'rotina'].includes(action) ? 'wellness' : action === 'atis' ? 'weather' : 'programacao', profile);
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
    const ticket = tickets.get(token) || (version === 'v1' && /^[0-9a-f]{24}$/.test(token || '') && recoverable(action)
      ? { at: now(), chat: String(profile.chatId), owner: owner(profile), actions: new Set([action]),
        factRevision: null, factPage: 0, navigation: null, prompt: null, recovered: true } : null);
    if (version !== 'v1' || !ticket || ticket.chat !== String(profile.chatId) || ticket.owner !== owner(profile) || !ticket.actions.has(action)) {
      await deps.answer(query.id, 'Este menu expirou. Use Menu → Reiniciar consulta ou escreva /reiniciar.');
      return true;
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
        await navigation(profile, query, ticket, `Consulta reiniciada.\n\n${menuGreeting()}`, 'home');
        return true;
      }
      if (ticket.prompt) {
        await navigation(profile, query, ticket, 'Consulta cancelada.', 'home');
        return true;
      }
      if (action === 'status' || action === 'status_refresh') {
        const panel = await statusText(profile);
        if (panel) await navigation(profile, query, ticket, panel, 'status');
        return true;
      }
      if (action === 'portao') {
        await openGate(profile, query, ticket);
        return true;
      }
      if (/^gate_\d+$/.test(action)) {
        const proof = ticket.navigation?.gateProof;
        const selected = proof?.choices?.[Number(action.slice(5))];
        if (!selected) return true;
        await lookupGate(profile, selected.flight, proof);
        return true;
      }
      if (action === 'home' || action === 'refresh') {
        if (String(profile.chatId) !== String(query.message?.chat?.id)) return true;
        const panel = await homePanel(profile);
        if (panel) await navigation(profile, query, ticket, (action === 'refresh' ? 'Menu atualizado.\n\n' : '') + panel.text, 'home', panel);
        return true;
      }
      if (pages[action]) {
        await navigation(profile, query, ticket, pageText[action] || 'Escolha uma opção:', action);
        return true;
      }
      if (action === 'rest_faq') {
        await navigation(profile, query, ticket, restFaq, 'regulamentacao');
        return true;
      }
      if (['diarias', 'financeiro', 'finance_details', 'financeiro_details'].includes(action)) {
        const detail = action.endsWith('_details');
        await navigation(profile, query, ticket, detail ? financialDetails : action === 'financeiro' ? 'Financeiro · dados indisponíveis nesta conversa. Consulte os dados disponíveis no app.' : missingFinanceReply(), action === 'diarias' ? 'finance' : action);
        return true;
      }
      await clearMessage(profile, query.message?.message_id);
      if (!await stillOwner(profile)) return true;
      if (action === 'conformidade') {
        await showFacts(profile);
      } else if (['duty_basis', 'duty_summary', 'duty_next', 'duty_prev'].includes(action)) {
        const page = ticket.factPage + (action === 'duty_next' ? 1 : action === 'duty_prev' ? -1 : 0);
        await showFacts(profile, action === 'duty_basis', ticket.factRevision, page);
      } else if (parameters[action]) {
        const flow = { owner: owner(profile), action, at: now(), prompt: null };
        flows.set(chat, flow);
        await ask(profile, flow, `${parameters[action]}\nOu toque em Cancelar.`);
      } else if (action === 'emergencia') await deps.emergency(query);
      else if (commands.has(action)) await execute(action, profile);
      return true;
    } finally { busy.delete(key); }
  }
  async function text(message = {}) {
    const chat = String(message.chat?.id || '');
    const factText = String(message.text || '').trim();
    if (/^(?:\/reiniciar(?:@\w+)?|reiniciar)$/i.test(factText)) {
      const profile = await identity(message);
      if (!profile) return false;
      await clearPrompt(profile, takeFlow(chat, flows.get(chat)));
      if (await stillOwner(profile)) await send(profile.chatId, 'Consulta reiniciada.\n\n' + menuGreeting(), 'home', profile);
      return true;
    }
    if (/^(?:\/?(?:menu|in[ií]cio)(?:@\w+)?|voltar ao menu)$/i.test(factText.replace(/^🏠\s*/u, ''))) {
      const profile = await identity(message);
      if (!profile || String(profile.chatId) !== chat) return false;
      await clearPrompt(profile, takeFlow(chat, flows.get(chat)));
      await openHome(profile);
      return true;
    }
    if (/^(?:\/status(?:@\w+)?|status)$/i.test(factText)) {
      const profile = await identity(message);
      if (!profile) return false;
      await clearPrompt(profile, takeFlow(chat, flows.get(chat)));
      await openStatus(profile);
      return true;
    }
    const gateRequest = /^(?:\/port[aã]o(?:@\w+)?|port[aã]o)(?:\s+(.+))?$/i.exec(factText.replace(/^🚪\s*/u,''));
    if (gateRequest) {
      const profile = await identity(message);
      if (!profile) return false;
      await clearPrompt(profile, takeFlow(chat, flows.get(chat)));
      if (gateRequest[1] && parseManualFlightQuery(gateRequest[1])) await lookupGate(profile, gateRequest[1]);
      else if (gateRequest[1]) await send(profile.chatId, parameters.gate_manual, 'portao', profile);
      else await openGate(profile);
      return true;
    }
    const restAnswer = replyToRestQuestion(factText);
    if (restAnswer) {
      const profile = await identity(message);
      if (!profile) return true;
      const retired = takeFlow(chat, flows.get(chat));
      await clearPrompt(profile, retired);
      if (await stillOwner(profile)) await send(chat, restAnswer, 'regulamentacao', profile);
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
    const valid = flow.action === 'gate_manual' ? Boolean(parseManualFlightQuery(value)) : flow.action === 'radar' ? /^(LA|JJ|G3|AD|AZU|LAN|TAM)\s?\d{2,5}$/.test(value) : /^[A-Z]{4}$/.test(value);
    if (!valid) {
      const retired = retirePrompt(prompt);
      await ask(profile, flow, `${parameters[flow.action]}\nPara sair, escreva Cancelar.`, retired);
      return true;
    }
    const retired = takeFlow(chat, flow); // Duplicate input cannot claim this prompt twice.
    await clearPrompt(profile, retired);
    if (!await stillOwner(profile)) return true;
    if (flow.action === 'gate_manual') await lookupGate(profile, value);
    else await execute(flow.action, profile, value);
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
