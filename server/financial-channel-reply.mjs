import { formatFinancialMinor } from '../shared/financialMoney.mjs';
import { financialPreviewMetadata } from '../shared/financialPreviewMetadata.mjs';

const labels = Object.freeze({ allowance:'Diárias', advance:'Adiantamentos', payroll:'Salário', vacation:'Férias' });
const unavailable = 'Não há uma previsão financeira com fonte verificada e autorização válida para esta conversa agora. Nenhum valor foi estimado aqui.';
const limited = 'Ainda não consigo confirmar depósitos realizados, complementos ou rubricas específicas (13º/PPR) nesta conversa. A consulta preparada cobre apenas previsões dos próximos 30 dias.';
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').replace(/[?!.]+$/,'').trim();
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value+'T12:00:00Z')) && new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
const displayDay = value => value.split('-').reverse().join('/');
const validZone = value => {
  if(typeof value!=='string'||!/^[-A-Za-z0-9_+\/]+$/.test(value)||value.length>80)return false;
  try { new Intl.DateTimeFormat('pt-BR',{timeZone:value}); return true; } catch { return false; }
};
const sourceDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value;

// Deliberately allowlisted forecasts. Historical, specific-rubric, ambiguous and
// unsupported requests must not silently become a generic salary prediction.
export function financialConversationQuery(value) {
  const text = normalize(value);
  if (/\b(?:13\s*[º°]?|decimo terceiro|ppr|plr|bonus|complemento|gratificacao|desconto|liquido depositado|caiu|recebi|ja foi pago|deposito realizado|historico|holerite)\b/u.test(text)) return {kind:'unsupported'};
  const aliases = {
    allowance:/^(?:\/diarias|diarias|proximas diarias|quanto vou receber de diarias|quanto vou receber nas proximas diarias)$/,
    advance:/^(?:\/adiantamentos|proximos adiantamentos|previsao de adiantamento)$/,
    payroll:/^(?:\/salario|previsao de salario|proximo salario|quanto vou receber de salario)$/,
    vacation:/^(?:\/ferias|previsao de ferias|quanto vou receber de ferias)$/,
  };
  for(const [category,pattern] of Object.entries(aliases)) if(pattern.test(text)) return {kind:'forecast',category};
  if (/\b(?:diarias|salario|ferias|adiantamento|financeiro)\b/.test(text)) return {kind:'unsupported'};
  return {kind:'other'};
}

// Formatting only. This module has no account authority, network, ledger writes
// or sender. The eventual host must use the guarded reader and revalidate before
// delivering private text. Returned amounts are never a send permit.
export function formatFinancialChannelReply(query, result) {
  if(query?.kind==='unsupported') return limited;
  if(query?.kind!=='forecast' || !Object.hasOwn(labels,query.category)) return null;
  const label=labels[query.category];
  if(result?.category!==query.category || result.source!=='persisted_financial_ledger' || result.horizonDays!==30 ||
    !['available','incomplete','no_data'].includes(result.state) || !Array.isArray(result.events) ||
    result.events.length>3 || (result.events.length && result.sourceFreshness!=='verified')) return label+' · '+unavailable;
  if(!result.events.length&&result.state==='available') return label+' · '+unavailable;
  if(!result.events.length) return label+' · '+(result.state==='incomplete'?'Há dados pendentes ou incompletos; não há valor confirmável nesta consulta.':'Não há previsão disponível para os próximos 30 dias. Isso não significa ausência de créditos ou saldo zero.');
  if(result.state==='no_data') return label+' · '+unavailable;
  const lines=[label+' · próximas previsões','Valores previstos, não depósitos confirmados.'];
  for(const event of result.events) {
    if(event?.category!==query.category||event.status!=='forecast'||!day(event.expectedPaymentDate)||!validZone(event.expectedPaymentTimezone)||!sourceDate(event.sourceAsOf)||
      financialPreviewMetadata(event).state!=='known'||(event.amountMinor!==null&&(!Number.isSafeInteger(event.amountMinor)||event.amountMinor<0))) return label+' · '+unavailable;
    const amount=event.amountMinor===null?'A conferir — valor ainda não disponível':formatFinancialMinor(event.amountMinor,event.currency);
    if(!amount) return label+' · '+unavailable;
    const period=displayDay(event.periodStart)+(event.periodEnd!==event.periodStart?' a '+displayDay(event.periodEnd):'');
    lines.push('• '+displayDay(event.expectedPaymentDate)+' ('+event.expectedPaymentTimezone+') · '+amount, '  Referência: '+period+' · fonte '+displayDay(event.sourceAsOf.slice(0,10))+' '+event.sourceAsOf.slice(11,16)+' UTC');
  }
  if(result.state==='incomplete'||result.events.some(x=>x.amountMinor===null)) lines.push('Há itens pendentes; não some como zero.');
  if(result.hasMore===true) lines.push('Há outros itens além destes três.');
  return lines.join('\n');
}
