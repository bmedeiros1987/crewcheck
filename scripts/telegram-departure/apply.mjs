import fs from 'node:fs';
const path = 'server.mjs';
let source = fs.readFileSync(path, 'utf8');
function replace(before, after) {
  if (source.includes(after)) return;
  if (!source.includes(before)) throw new Error('[telegram-departure] changed anchor: ' + before.slice(0, 100));
  source = source.replace(before, after);
}
const importLine = "import { createTelegramDeparture } from './server/concierge/telegram-departure.mjs';";
if (!source.includes(importLine)) source = importLine + '\n' + source;
const menuRuntime = 'const crewcheckMenu = createTelegramMenu({';
const runtime = "const crewcheckDeparture = createTelegramDeparture({ getProfile: telegramProfileForChatAsync, loadSnapshot: conciergeLoadSnapshot, accessMatches: conciergeAccessMatches, programs: roster => conciergeJourneyProgramRecords(roster, conciergeProgramRecords(roster)), travel: conciergeTravelEstimate, airportPoints: WEATHER_AIRPORT_POINTS, calculateWindow: calculateDepartureWindow });";
if (!source.includes(runtime)) replace(menuRuntime, runtime + '\n\n' + menuRuntime);
// Direct commands (including one-time confirmation) are handled before the
// conversational rewrites; ordinary channels retain their existing producer.
const wrapper = "  if (profile.channel === 'app' || profile.channel === 'whatsapp') {\n    const publicRestReply = replyToRestQuestion(text);\n    if (publicRestReply) return publicRestReply;\n  }";
replace(wrapper, wrapper + "\n  if (profile.channel === 'telegram' && (/^\\/(?:saida(?:_localizacao|_confirmar_[a-f0-9]{10})?)(?:@\\w+)?(?:\\s|$)/i.test(String(text).trim()) || (typeof matchesDepartureIntent === 'function' && matchesDepartureIntent(text)))) return crewcheckDeparture.reply(snapshot, profile, text);");
const resolved = '  const resolved = await conciergeSemanticResolveV14338(semantic, profile, currentSnapshot, inputContext);';
replace(resolved, resolved + "\n  if (profile.channel === 'telegram' && !resolved.handled && (semantic.intent === 'departure' || /^\\/saida(?:@\\w+)?(?:\\s|$)/i.test(String(resolved.rewrite || semantic.rewrite || '').trim()))) return crewcheckDeparture.reply(currentSnapshot, profile, '/saida');");
// Unwrap only the module's private branded message. The current owner and facts
// are checked immediately before existing owner-aware markup and again after it.
// Safety net for any later runtime caller using the legacy Premium producer.
const premium = 'async function conciergePremiumDepartureReply(snapshot, profile = {}) {';
replace(premium, premium + "\n  if (profile.channel === 'telegram') return crewcheckDeparture.reply(snapshot, profile, '/saida');");
const rawReplyTail = "    : await buildTelegramConciergeReplyCore(resolved.rewrite || semantic.rewrite || text, profile, currentSnapshot);";
replace(rawReplyTail, rawReplyTail + "\n  if (profile.channel === 'telegram' && typeof crewcheckDeparture !== 'undefined' && crewcheckDeparture.message(rawReply)) return rawReply;");
const sender = '  extra = await crewcheckMenu.markup(chatId, extra);';
replace(sender, "  const departure = text && typeof text === 'object' && typeof crewcheckDeparture !== 'undefined' ? crewcheckDeparture.message(text) : null;\n  if (departure) {\n    if (!await crewcheckDeparture.canSend(chatId, departure)) return { ok: false, message: 'Contexto da saída alterado.' };\n    text = departure.text;\n    extra = { ...extra, reply_markup: crewcheckDeparture.markup(departure, extra.reply_markup) };\n  }\n" + sender);
const stopped = "  if (extra === null) return { ok: false, message: 'Contexto da consulta alterado.' };";
replace(stopped, stopped + "\n  if (departure && !await crewcheckDeparture.canSend(chatId, departure)) return { ok: false, message: 'Contexto da saída alterado.' };");
const voice = '    const reply = await buildTelegramConciergeReply(transcript, profile, snapshot);';
replace(voice, voice + "\n    if (typeof crewcheckDeparture !== 'undefined' && crewcheckDeparture.message(reply)) { await sendTelegramMessage(chatId, reply, { reply_markup: conciergeReplyKeyboard(normalizeConciergeButtonText(transcript)) }); return true; }");
replace("'Vou priorizar estas coordenadas por até 6 horas para /saida, /hospitais, /farmacias e /academias.'", "'Para Saída, confirme um ponto compartilhado há até 10 minutos. Buscas próximas podem usar a referência por até 6 horas.'");
fs.writeFileSync(path, source);
console.log('[telegram-departure] one-time confirmation, current owner, compatible recent point; no radar or new provider call');
