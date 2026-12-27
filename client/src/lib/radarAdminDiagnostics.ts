/** Admin-only text for the finite, sanitized radar observations of /api/radar-health. */
type Provider = { key?: string; configured?: boolean; enabled?: boolean;accessMode?:string; oagUsage?: {state?: string; today?: number | null;last33Days?: number | null;dailyLimit?: number | null;monthlyLimit?: number | null}; lastOkAt?: string | null; lastFailAt?: string | null; lastHttpStatus?: number | null; lastErrorAt?: string | null; lastProviderErrorKind?: string; cooldownUntil?: string | null; usage?: { today: number; last31Days: number; dailyLimit: number | null; monthlyLimit: number | null } };
type Counts = { networkAttempts?: number; timeouts?: number; matchedWithGateResults?: number; matchedWithoutGateResults?: number;cacheHits?:number;coalescedReads?:number };

const NAMES: Record<string, string> = { oag: 'OAG (duas chaves, uma cota)', aviationstack: 'Aviationstack', airlabs: 'AirLabs', airlabs_2: 'AirLabs (2ª chave)', airlabs_3: 'AirLabs (3ª chave)', airlabs_4: 'AirLabs (4ª chave)', aerodatabox: 'AeroDataBox', flightaware: 'FlightAware', custom: 'Fonte própria', 'cirium-sky': 'Cirium Sky', 'cirium-flex': 'Cirium Flex' };
const KINDS: Record<string, string> = {
  'rate-limit': 'muitas consultas seguidas', 'hourly-quota': 'limite por hora atingido', 'daily-quota': 'limite diário atingido', 'monthly-quota': 'limite mensal atingido',
  'limit-unknown': 'limite de uso atingido', 'access-error': 'chave ou permissão recusada', 'no-data': 'voo não encontrado na fonte', 'application-error': 'a fonte devolveu erro', 'http-error': 'a fonte devolveu erro',
};
const clock = (value: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));

export function radarProviderLines(payload: any, now = Date.now()): Array<{ key: string; name: string; text: string }> {
  if (!Array.isArray(payload?.providers)) return [];
  return (payload.providers as Provider[]).filter(item => item?.configured && item.key).map(item => {
    const counts: Counts = payload.attemptDiagnostics?.providers?.find((row: any) => row?.provider === item.key)?.counts || {};
    const failed = Date.parse(item.lastFailAt || ''), worked = Date.parse(item.lastOkAt || ''), failing = Number.isFinite(failed) && !(worked > failed);
    const parts: string[] = [];
    if(item.key==='oag'){
      const usage=item.oagUsage;
      parts.push(item.enabled?(item.accessMode==='owner'?'Teste privado manual':'Limites locais ativos'):'Configurada, mas desativada');
      if(typeof counts.networkAttempts==='number')parts.push(`${counts.networkAttempts} ${counts.networkAttempts===1?'consulta':'consultas'} desde reinício, ${counts.matchedWithGateResults||0} com portão, ${counts.cacheHits||0} cache, ${counts.coalescedReads||0} compartilhadas`);
      if(usage?.state==='known'&&typeof usage.today==='number'&&typeof usage.last33Days==='number')parts.push(`reservas locais: ${usage.today}${usage.dailyLimit==null?'': ' de '+usage.dailyLimit} hoje UTC, ${usage.last33Days}${usage.monthlyLimit==null?'':' de '+usage.monthlyLimit} em 33 dias`);
      else parts.push('reservas locais indisponíveis');
      parts.push('consumo oficial não confirmado');
      return {key:item.key,name:NAMES[item.key],text:parts.join(' · ')};
    }
    if (failing) {
      const reason = KINDS[item.lastProviderErrorKind || ''] || (counts.timeouts ? 'sem resposta a tempo' : 'falha na consulta');
      parts.push(`Falhou às ${clock(item.lastFailAt!)}: ${reason}${item.lastHttpStatus ? ` (HTTP ${item.lastHttpStatus})` : ''}`);
      if (Date.parse(item.cooldownUntil || '') > now) parts.push(`em pausa até ${clock(item.cooldownUntil!)}`);
    } else parts.push(Number.isFinite(worked) ? `Respondeu às ${clock(item.lastOkAt!)}` : 'Ainda não consultada desde a última atualização do servidor');
    if (counts.networkAttempts) parts.push(`${counts.networkAttempts} ${counts.networkAttempts === 1 ? 'consulta' : 'consultas'}, ${counts.matchedWithGateResults || 0} com portão`);
    const usage = item.usage;
    const of = (used: number, limit: number | null) => limit === null ? `${used}` : `${used} de ${limit}`;
    if (usage && Number.isFinite(usage.today) && Number.isFinite(usage.last31Days)) parts.push(`cota usada: ${of(usage.today, usage.dailyLimit)} hoje, ${of(usage.last31Days, usage.monthlyLimit)} em 31 dias`);
    return { key: item.key!, name: NAMES[item.key!] || item.key!, text: parts.join(' · ') };
  });
}
