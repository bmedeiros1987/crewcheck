import { useState } from 'react';
import { calculateStayWakeup, stayLocalInstant, type StayAlarmChoice, type StayBreakfastPlan } from '@shared/stay-edit-plan.mjs';
import { presentStayInstant } from '@shared/stay-time-presentation.mjs';

type Props = {
  eventId: string;
  hotelApzIso: string;
  timeZone: string;
  choice: StayAlarmChoice | undefined;
  defaultLeadMinutes: number | undefined;
  nativeTestReady?: boolean;
  nativePermission?: 'checking' | 'unknown' | 'denied' | 'granted';
  cancelled?: boolean;
  cancelling?: boolean;
  onProgram?: (alarmAt: string, hotelReportAt: string) => void;
  defaultWithoutBreakfastMinutes: number | undefined;
  breakfastPlan: StayBreakfastPlan;
  onBreakfastPlan: (plan: StayBreakfastPlan) => void;
  onChoice: (choice: StayAlarmChoice | undefined) => void;
  displayTimeZone?: string | null;
};

/** Calculator only; native host admission and scheduling remain separately gated. */
export default function StayHotelAlarmPreview({ eventId, hotelApzIso, timeZone, choice, defaultLeadMinutes, defaultWithoutBreakfastMinutes, breakfastPlan, onBreakfastPlan, onChoice, displayTimeZone, nativeTestReady, nativePermission, cancelled, cancelling, onProgram }: Props) {
  const [, refreshPreview] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; copied: boolean } | null>(null);
  const scope = { accountId: 'calculation-only', rosterId: 'current-view', rosterRevision: 'preview' };
  const stay = { ...scope, id: eventId, eventId, timeZone };
  const hotelApz = hotelApzIso ? { ...scope, source: 'manual', stayId: eventId, rosterEventId: eventId,
    hotelReportAt: hotelApzIso, timeZone, confirmed: true } : null;
  const calculate = () => calculateStayWakeup({ scope, stay, hotelApz, now: Date.now(), choice, defaultLeadMinutes, defaultWithoutBreakfastMinutes, breakfastPlan });
  const calculated = calculate();
  const blocked = nativePermission !== undefined && nativePermission !== 'granted';
  function program() {
    if (cancelled || cancelling || blocked) return;
    const current = calculate();
    if (current.action !== 'calculated' || current.eligible !== true) { refreshPreview(value => value + 1); return; }
    return onProgram?.(current.scheduledAt, current.hotelReportAt);
  }
  const selectedDefault = breakfastPlan === 'with' ? defaultLeadMinutes : breakfastPlan === 'without' ? defaultWithoutBreakfastMinutes : undefined;
  const mode = choice?.mode || 'auto';
  const displayed = calculated.action === 'calculated' && displayTimeZone ? presentStayInstant(calculated.scheduledAt, displayTimeZone) : calculated.display;
  // The phone's Clock interprets a typed time in its own time zone, not the
  // hotel, base or UTC display preference used in the timetable.
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const manualClock = !nativeTestReady && calculated.action === 'calculated' && calculated.eligible === true
    ? presentStayInstant(calculated.scheduledAt, deviceZone) : null;
  const copyKey = manualClock?.status === 'available' ? `${eventId}:${manualClock.instant}:${manualClock.timeZone}` : '';
  async function copyClock() {
    if (manualClock?.status !== 'available') return;
    const current = calculate();
    if (current.action !== 'calculated' || current.eligible !== true ||
      current.scheduledAt !== manualClock.instant ||
      Intl.DateTimeFormat().resolvedOptions().timeZone !== manualClock.timeZone) {
      refreshPreview(value => value + 1);
      return;
    }
    try {
      await navigator.clipboard.writeText(manualClock.clock);
      setCopyFeedback({ key: copyKey, copied: true });
    } catch {
      setCopyFeedback({ key: copyKey, copied: false });
    }
  }
  const difference = calculated.differenceMinutes;
  const differenceLabel = typeof difference === 'number' && difference > 0
    ? `${Math.floor(difference / 60) ? `${Math.floor(difference / 60)} h ` : ''}${difference % 60 ? `${difference % 60} min ` : ''}antes da APZ no hotel`.trim() : null;
  const alarmZone = choice?.mode === 'absolute' ? choice.timeZone || timeZone : timeZone;
  let absoluteLocal = '';
  try {
    if (choice?.mode === 'absolute' && choice.alarmAt && alarmZone) {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: alarmZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(choice.alarmAt)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
      absoluteLocal = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
    }
  } catch {}
  return <section className="cc139-card" aria-label="Prévia do despertador do pernoite">
    <h2>Despertador deste pernoite</h2>
    <p>A referência é a apresentação confirmada no hall do hotel (APZ no hotel). APZ da escala, check-in, decolagem e pickup não a substituem.</p>
    <div className="cc139-form"><label>Café antes da apresentação no hall<select value={breakfastPlan} onChange={event => onBreakfastPlan(event.target.value as StayBreakfastPlan)}>
      <option value="unknown">Escolher com ou sem café</option><option value="with">Com café</option><option value="without">Sem café</option>
    </select></label></div>
    <p>Escolha deste pernoite; não confirma que o hotel oferece café. Seus horários individuais e exatos são preservados.</p>
    <details><summary>Configurar despertador</summary><div className="cc139-form">
      <label>Modo do despertador<select value={mode} onChange={event => onChoice(event.target.value === 'absolute'
        ? { mode: 'absolute', alarmAt: '', timeZone } : event.target.value === 'relative' ? { mode: 'relative' } : undefined)}>
        <option value="auto">Auto · antecedência padrão</option><option value="relative">Antecedência individual</option><option value="absolute">Horário exato</option></select></label>
      {mode !== 'absolute' ? <>
        <label>Antecedência deste pernoite<select value={!choice ? 'default' : String(choice.mode === 'relative' ? choice.leadMinutes ?? '' : '')}
          onChange={event => onChoice(event.target.value === 'default' ? undefined : { mode: 'relative', leadMinutes: event.target.value === '' ? undefined : Number(event.target.value) })}>
          <option value="default">Usar padrão {selectedDefault === undefined ? '(confirme com ou sem café)' : `(${selectedDefault} min)`}</option>
          <option value="">Escolher antecedência individual</option>
          <option value="90">90 min</option><option value="60">60 min</option>
          {choice?.mode === 'relative' && Number.isInteger(choice.leadMinutes) && ![60, 90].includes(choice.leadMinutes || 0) && <option value={choice.leadMinutes}>Personalizada · {choice.leadMinutes} min</option>}
        </select></label>
        <label>Antecedência personalizada (minutos)<input type="number" min="0" max="720" value={choice?.mode === 'relative' && Number.isInteger(choice.leadMinutes) ? choice.leadMinutes : ''}
          onChange={event => onChoice({ mode: 'relative', leadMinutes: event.target.value === '' ? undefined : Number(event.target.value) })}/></label>
      </> : <label className="wide">Data e horário exatos · {alarmZone || 'confirme o fuso'}<input type="datetime-local" value={absoluteLocal}
        onChange={event => { const [day, clock] = event.target.value.split('T'); const epoch = stayLocalInstant(day, clock, alarmZone);
          onChoice({ mode: 'absolute', alarmAt: epoch === null ? '' : new Date(epoch).toISOString(), timeZone: alarmZone }); }}/></label>}
    </div></details>
    <p><strong>Modo ativo: {mode === 'auto' ? 'Auto · antecedência padrão' : mode === 'absolute' ? 'horário exato' : 'antecedência individual da APZ no hotel'}</strong></p>
    {mode === 'auto' && <p>Auto usa o hall confirmado menos {defaultLeadMinutes ?? '—'} min com café ou {defaultWithoutBreakfastMinutes ?? '—'} min sem café, conforme sua escolha explícita. Ambos os padrões podem ser editados abaixo; a antecedência individual também pode ser alterada.</p>}
    {calculated.action === 'calculated' ? <>
      <p role="status"><strong>{displayTimeZone === null ? 'Despertar calculado na fonte' : 'Despertar calculado'}: {displayed.clock} · {displayed.date} · {displayed.timeZone}{displayed.offset ? ` · ${displayed.offset}` : ''}</strong></p>
      {differenceLabel && <p role="status">{differenceLabel}</p>}
      {calculated.warnings.includes('alarm-not-before-hotel-apz') && <p role="alert">O horário escolhido não é anterior à APZ no hotel. Sua escolha foi mantida; revise antes de programar.</p>}
      {calculated.warnings.includes('alarm-past') && <p role="alert">O horário escolhido já passou. Sua escolha foi mantida.</p>}
      {!calculated.hotelReportAt && <p role="alert">APZ no hotel ausente ou não confirmada. Informe-a manualmente antes de programar.</p>}
    </> : <p role="status">{!timeZone ? 'Confirme o fuso do hotel para calcular.' : !hotelApzIso && mode !== 'absolute' ? 'APZ no hotel ausente. Informe-a manualmente.' : calculated.reason === 'breakfast-plan-unconfirmed' ? 'Escolha com ou sem café para calcular no modo Auto. Não inferimos café pelo horário.' : 'Informe data, horário e antecedência válidos.'}</p>}
    {cancelling && <p role="status">Confirmando o cancelamento neste aparelho…</p>}
    {nativeTestReady && !cancelled && !cancelling && blocked && <p role="status">
      {nativePermission === 'checking' ? 'Verificando o acesso do despertador…' : nativePermission === 'denied'
        ? 'Acesso indisponível. Confira as notificações, o canal do despertador e Alarmes e lembretes nas Configurações do Android.'
        : 'Não foi possível verificar o acesso do despertador. Valide a sessão deste aparelho para tentar de novo.'}
    </p>}
    {nativeTestReady && !cancelled && !cancelling && !blocked && calculated.action === 'calculated' && calculated.scheduledAt && calculated.hotelReportAt &&
      <button type="button" disabled={calculated.eligible !== true} onClick={program}>Confirmar tentativa de notificação neste aparelho</button>}
    {nativeTestReady
      ? <p>A tentativa de notificação exige confirmação explícita; recibo não confirma entrega ou som.</p>
      : <div>
        <p><strong>Nenhum alarme foi programado.</strong> Crie no Relógio do celular.</p>
        {manualClock?.status === 'available' && <>
          <p>Horário sugerido neste aparelho: <strong>{manualClock.clock}</strong> · {manualClock.date} · {manualClock.timeZone}</p>
          <button type="button" onClick={() => { void copyClock(); }}>Copiar horário</button>
        </>}
        <p role="status">{copyKey && copyFeedback?.key === copyKey
          ? copyFeedback.copied ? 'Horário copiado. Nenhum alarme foi programado.' : 'Não foi possível copiar. Digite o horário no Relógio.'
          : ''}</p>
      </div>}

    <p>A edição deste pernoite não altera a antecedência padrão. Salve as alterações para mantê-las nesta conta e neste aparelho. Dados MyCrewCare continuam desligados.</p>
  </section>;
}
