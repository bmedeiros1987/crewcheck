import { publishedGateDate, radarSourceEpoch } from '../../../../shared/gate-query-day.mjs';

type ConciergeStatus = {
  ok?: boolean;
  linked?: boolean;
  message?: string;
  rosterMessage?: string;
  hasRoster?: boolean;
  roster?: { updatedAt?: unknown; roster?: { days?: { date?: unknown }[] } | null } | null;
};

type BotState = ConciergeStatus | null;

// Both refresh and the functional update after a question can invalidate the
// snapshot. Do this atomically so a later boolean cannot revive its old dates.
export function reduceConciergeStatus(
  current: BotState,
  update: BotState | ((previous: BotState) => BotState),
): BotState {
  const next = typeof update === 'function' ? update(current) : update;
  if (!next?.roster || next.hasRoster === true) return next;
  return { ...next, roster: null };
}

const brt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const display = (key: string) => key.split('-').reverse().join('/');

// The bot stores preferences in the same snapshot. A recent write alone says
// nothing about the dates covered by the roster or the active app revision.
export function conciergeRosterPreview(status: ConciergeStatus | null, now = Date.now()) {
  if (!status) return { value: 'Verificando', detail: 'Consultando a escala no bot.' };
  if (status.hasRoster === false) return { value: 'Aguardando', detail: 'Envie o PDF ou sincronize a escala.' };
  if (status.hasRoster !== true) return { value: 'Indisponível', detail: 'Tente atualizar o status.' };

  const days = status.roster?.roster?.days;
  const dates = Array.isArray(days) ? days.map(day => publishedGateDate(day?.date)) : [];
  if (!dates.length || dates.some(date => !date)) {
    return { value: 'Não confirmada', detail: 'Datas da escala indisponíveis.' };
  }
  const today = brt.format(now);
  if (dates.every(date => date < today)) {
    const last = dates.reduce((latest, date) => date > latest ? date : latest);
    return { value: 'Escala antiga', detail: `Última data em ${display(last)}. Confira a escala atual.` };
  }

  const updated = radarSourceEpoch(status.roster?.updatedAt);
  if (!Number.isFinite(updated) || updated > now) {
    return { value: 'Não confirmada', detail: 'Data de atualização indisponível.' };
  }
  const saved = brt.format(updated);
  if (saved < today) {
    return { value: 'Verifique a cópia', detail: `Registro de ${display(saved)}. Pode estar desatualizado.` };
  }
  if (!dates.includes(today)) return { value: 'Sem data de hoje', detail: 'Confira o período da escala.' };
  return { value: 'Cópia disponível', detail: 'Há dados de hoje. Escala ativa não confirmada.' };
}
