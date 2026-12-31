import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, FileDown, ImageDown, Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { FinancialPrivacyToggle, useFinancialPrivacy } from '@/components/finance/FinancialPrivacy';
import { ABSENCE_REASONS_SETTING, parseAbsenceReasons } from '@/lib/absenceImpact';
import { archivedRosterByMonth, isUtcCopyOf, type ArchivedMonth } from '@/lib/archivedMonths';
import * as rosterDatabase from '@/lib/databaseClient';
import type { CrewRoster, RosterDay } from '@/lib/pdfParser';
import { readFinancialSetting } from '@/lib/financialSettingStore';
import { listGymVisits } from '@/lib/gymVisits';
import { listPlatformStays } from '@/lib/platformClient';
import { listOwnedPlannedRosters } from '@/lib/plannedRosterStore';
import { listArchivedRosters } from '@/lib/rosterArchive';
import { loadStayEditor } from '@/lib/stayEditorStore';
import { buildYearRecap, countLabel, hoursLabel, monthName, periodLabel, recapChanges, recapDays, recapOpening, recapPeriods, recapTitle, type MonthChange, type MoneyDelta, type Ranking, type RecapPoint, type RosterChanges, type SavedStay, type YearRecap as Recap } from '@/lib/yearRecap';
import { captureAuthSession, getStoredUser } from '@/lib/authClient';
import { buildRecapShareModel, recapGroundTime } from '@/lib/recapExportMetrics';
import { requestBlobDownload } from '@/lib/blobDownload';
import { downloadYearRecap, sendYearRecapByEmail, sendYearRecapToTelegram } from '@/lib/yearRecapDelivery';
import { RecapMagnitudeCard } from './RecapMagnitudeCard';
import './year-recap.css';

type Props = {
  roster: CrewRoster;
  pointOf: (airport: string) => RecapPoint | null;
  renderMap: (airports: Recap['airports'], segments: Recap['segments']) => ReactNode;
  /** The app's own published x executed comparison, with its salary and allowance rules. */
  compareMonth: (planned: CrewRoster, executed: CrewRoster) => MonthChange;
  onAddRosters: () => void;
};
const TOP = 5;
/** The display window is added to databaseClient when the sources are prepared; before that, only the open roster is read. */
const { financialRosterCrewIdentity, openRosterDisplayWindow = async (primary: CrewRoster) => primary } = rosterDatabase as
  Pick<typeof rosterDatabase, 'financialRosterCrewIdentity'> & { openRosterDisplayWindow?: (primary: CrewRoster) => Promise<CrewRoster> };
/** Wall clock in Brasília, the civil time the rosters are published in. */
const brasiliaNow = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(' ', 'T');

function RankingCard({ ranking }: { ranking: Ranking }) {
  const [all, setAll] = useState(false);
  const most = ranking.items[0].count;
  return <>
    <h2>{ranking.title}</h2>
    <ol>{(all ? ranking.items : ranking.items.slice(0, TOP)).map((item, index) => <li key={`${item.label}|${item.detail || ''}`}>
      <b>{index + 1}</b>
      <span><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}<i aria-hidden="true" style={{ width: `${Math.max(3, item.count / most * 100)}%` }}/></span>
      <em>{countLabel(item.count, ranking.unit)}</em>
    </li>)}</ol>
    {ranking.items.length > TOP && <button type="button" className="cc-recap-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Ver todos (${ranking.items.length})`}</button>}
  </>;
}

/** Hotels and rooms the crew member saved for their stays: this device first, then the account. */
async function savedStays(): Promise<SavedStay[]> {
  const local = Object.values(loadStayEditor().stays as Record<string, any>).map(({ draft }) => draft);
  const account = await listPlatformStays().then((payload) => (payload.localOnly ? [] : payload.stays || []), () => []);
  return [...local, ...account].map((item: any) => ({ date: String(item?.stayDate || '').slice(0, 10), airport: String(item?.airport || ''), hotel: String(item?.hotelName || ''), room: String(item?.room || '') }));
}

/** Months whose published roster is still kept on this device, against what the account or the archive holds as executed. */
async function changedMonths(roster: CrewRoster, archive: readonly ArchivedMonth[], compareMonth: Props['compareMonth']): Promise<MonthChange[]> {
  const planned = listOwnedPlannedRosters(), crew = financialRosterCrewIdentity(roster);
  if (!planned.length) return [];
  const saved = await rosterDatabase.listSavedRosters().catch(() => []);
  const results = await Promise.all(planned.map(async ({ period: { year, month }, roster: published }) => {
    const same = (item: { year?: number | null; month?: number | null }) => item.year === year && item.month === month;
    const summary = saved.find((item) => same(item) && (!crew || financialRosterCrewIdentity(item as unknown as CrewRoster) === crew));
    const executed = same(roster) ? roster
      : (summary && await rosterDatabase.openSavedRoster(summary.id, summary).then((data) => data.roster, () => null)) || archive.find(same)?.chosen.roster;
    if (!executed?.days?.length || (crew && financialRosterCrewIdentity(published) !== crew)) return null;
    // The same roster printed in UTC would look like a change on every flight.
    if (isUtcCopyOf(published, executed) || isUtcCopyOf(executed, published)) return null;
    try { return compareMonth(published, executed); } catch { return null; }
  }));
  return results.filter((item): item is MonthChange => Boolean(item));
}

function ChangesCard({ changes }: { changes: RosterChanges }) {
  const privacy = useFinancialPrivacy();
  const money = (items: MoneyDelta[]) => items.map(({ currency, value }) => privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value))).join(' · ');
  const months = (periods: string[]) => periods.map((value) => monthName(Number(value.slice(5))).toLowerCase()).join(', ');
  const none = !changes.lost.length && !changes.gained.length && !changes.unknownPay.length && !changes.unknownAllowances.length;
  return <>
    <h2>Publicada x executada</h2>
    <dl>
      <div><dt>Alterações</dt><dd>{changes.changes}</dd></div>
      <div><dt>Dias alterados</dt><dd>{changes.days}</dd></div>
      <div><dt>Folgas retiradas</dt><dd>{changes.daysOffLost}</dd></div>
      {changes.lost.length > 0 && <div data-lost><dt>Perdeu, estimado</dt><dd>{money(changes.lost)}</dd></div>}
      {changes.gained.length > 0 && <div data-gained><dt>Ganhou, estimado</dt><dd>{money(changes.gained)}</dd></div>}
      {none && <div><dt>Diferença estimada</dt><dd>Nenhuma</dd></div>}
    </dl>
    {changes.lost.length + changes.gained.length > 0 && <FinancialPrivacyToggle/>}
    <p className="cc-recap-note">Compara {months(changes.months)}.{changes.unknownPay.length > 0 && ` Falta dado para a parte variável de ${months(changes.unknownPay)}.`}{changes.unknownAllowances.length > 0 && ` Falta dado para as diárias de ${months(changes.unknownAllowances)}.`} A empresa pode pagar parte da diferença: confira no holerite.</p>
  </>;
}

/** Year or month in review, one ranking per card. Only reads; changes nothing. */
export function YearRecap({ roster, pointOf, renderMap, compareMonth, onAddRosters }: Props) {
  const [days, setDays] = useState<RosterDay[] | null>(null);
  const [base, setBase] = useState('');
  const [mode, setMode] = useState<'year' | 'month' | ''>('');
  const [chosen, setChosen] = useState('');
  const [stays, setStays] = useState<SavedStay[]>([]);
  const [changes, setChanges] = useState<MonthChange[]>([]);
  const [card, setCard] = useState(0);
  const [busy, setBusy] = useState('');
  const [account, setAccount] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const loaded = useRef<{ roster: CrewRoster; session: ReturnType<typeof captureAuthSession> } | null>(null);
  const selectedExport = useRef('');
  const [now] = useState(brasiliaNow);

  useEffect(() => {
    const restart = () => { loaded.current = null; setDays(null); setStays([]); setChanges([]); setAccount((value) => value + 1); };
    const storage = (event: StorageEvent) => { if (event.key === null || ['crewcheck_auth_user', 'crewcheck_auth_token'].includes(event.key)) restart(); };
    const events = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    events.forEach(name => window.addEventListener(name, restart)); window.addEventListener('storage', storage);
    return () => { events.forEach(name => window.removeEventListener(name, restart)); window.removeEventListener('storage', storage); };
  }, []);
  useEffect(() => {
    let alive = true;
    loaded.current = null;
    const session = captureAuthSession();
    const current = () => alive && session.isCurrent();
    void (async () => {
      const [history, archived] = await Promise.all([
        openRosterDisplayWindow(roster).catch(() => roster),
        listArchivedRosters().catch(() => []),
      ]);
      if (!current()) return;
      // A colleague's PDF kept in the archive must not enter this person's year.
      const crew = financialRosterCrewIdentity(roster);
      const months = archivedRosterByMonth(archived.filter((item) => !!crew && !!item.roster && financialRosterCrewIdentity(item.roster) === crew));
      setBase(roster.days?.length ? roster.base : months[months.length - 1]?.chosen.roster.base || '');
      loaded.current = { roster, session };
      setDays(recapDays(history.days || [], months));
      // Slower reads complete the cards afterwards and never hold the screen.
      void savedStays().then((value) => { if (current()) setStays(value); }, () => undefined);
      void changedMonths(roster, months, compareMonth).then((value) => { if (current()) setChanges(value); }, () => undefined);
    })();
    return () => { alive = false; loaded.current = null; };
  }, [roster, account, compareMonth]);

  const periods = useMemo(() => recapPeriods(days || [], now), [days, now]);
  const opening = useMemo(() => recapOpening(periods, now), [periods, now]);
  const monthly = mode ? mode === 'month' : opening.monthly;
  const options = monthly ? periods.months : periods.years;
  const period = options.includes(chosen) ? chosen : monthly ? opening.month : opening.year;
  const recap = useMemo(() => (days && period ? buildYearRecap(days, { period, now, base, pointOf, stays, gyms: listGymVisits(), absenceAnswers: parseAbsenceReasons(readFinancialSetting(ABSENCE_REASONS_SETTING)) }) : null), [days, period, now, base, pointOf, stays]);
  const ground = useMemo(() => (recap && days ? recapGroundTime(roster, days, recap, now) : { minutes: null, measured: 0, candidates: 0 }), [roster, days, period, now]);
  selectedExport.current = period || '';
  const changed = useMemo(() => (period ? recapChanges(changes, period) : null), [changes, period]);

  if (!days) return <p className="cc-recap-note" role="status">Montando sua retrospectiva…</p>;
  if (!recap || !recap.totals.flights) return <article className="cz-empty-real"><h2>Ainda não há voos para mostrar</h2><p>Importe a escala ou adicione as escalas antigas.</p><button type="button" onClick={onAddRosters}>Adicionar escalas</button></article>;

  const { totals } = recap;
  const cards: Array<{ id: string; body: ReactNode }> = [
    { id: 'total', body: <>
      <h2>{recapTitle(recap)}</h2>
      <p className="cc-recap-hero"><strong>{totals.flights.toLocaleString('pt-BR')}</strong><span>{totals.flights === 1 ? 'voo' : 'voos'}</span></p>
      <dl>
        <div><dt>Horas de voo</dt><dd>{hoursLabel(totals.hours)}</dd></div>
        <div><dt>Pernoites</dt><dd>{totals.stays}</dd></div>
        <div><dt>Cidades</dt><dd>{totals.cities}</dd></div>
        <div><dt>Folgas</dt><dd>{totals.daysOff}</dd></div>
        {totals.km > 0 && <div><dt>Distância em linha reta</dt><dd>{totals.km.toLocaleString('pt-BR')} km</dd></div>}
        {totals.extras > 0 && <div><dt>Voos como extra</dt><dd>{totals.extras}</dd></div>}
      </dl>
    </> },
    { id: 'milestones', body: <RecapMagnitudeCard key={period} km={totals.km} hours={totals.hours} active={card === 1}/> },
    { id: 'map', body: <><h2>Por onde passei</h2>{renderMap(recap.airports, recap.segments)}</> },
    ...recap.rankings.map((ranking) => ({ id: ranking.id, body: <RankingCard key={`${period}-${ranking.id}`} ranking={ranking}/> })),
    ...(recap.records.length ? [{ id: 'records', body: <><h2>Recordes</h2><dl className="cc-recap-records">{recap.records.map((record) => <div key={record.title}><dt>{record.title}</dt><dd>{record.value}<small>{record.detail}</small></dd></div>)}</dl></> }] : []),
    { id: 'absences', body: <><h2>Licenças e faltas</h2><dl className="cc-recap-records">{recap.absences.map((item) => <div key={item.reason}><dt>{item.label}</dt><dd>{countLabel(item.days, ['dia', 'dias'])}{item.days > 0 && <small>{countLabel(item.times, ['vez', 'vezes'])}</small>}</dd></div>)}</dl><p className="cc-recap-note">Como está na escala. Só você vê.</p></> },
    ...(changed ? [{ id: 'changes', body: <ChangesCard changes={changed}/> }] : []),
  ];
  const choose = (value: string) => { setChosen(value); setCard(0); track.current?.scrollTo({ left: 0 }); };
  const go = (index: number) => {
    const target = track.current?.children[index] as HTMLElement | undefined;
    if (target) track.current!.scrollTo({ left: target.offsetLeft - track.current!.offsetLeft, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const run = async (name: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(name);
    try { await action(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Não consegui enviar agora.'); } finally { setBusy(''); }
  };
  const telegram = () => run('telegram', async () => {
    if (await sendYearRecapToTelegram(recap)) toast.success('Retrospectiva enviada no seu Telegram.');
    else toast.message('Conecte seu Telegram para receber.', { action: { label: 'Conectar', onClick: () => { window.location.href = '/telegram'; } } });
  });
  const email = () => run('email', async () => { toast.success(`Retrospectiva enviada para ${await sendYearRecapByEmail(recap)}.`); });
  // Local exports are admitted only for the same account generation and a
  // matching crew ID. A name, an absent ID, or a previous session is not proof.
  const evidence = loaded.current;
  const exportCurrent = () => {
    const user = getStoredUser();
    return !!evidence && loaded.current === evidence && evidence.roster === roster && evidence.session.isCurrent()
      && !!evidence.session.token && !!evidence.session.owner && !!user?.crewId
      && !['visitor', 'guest'].includes(user.role || '') && !!roster.crewId
      && financialRosterCrewIdentity({ crewId: user.crewId, crewName: '' } as CrewRoster) === financialRosterCrewIdentity(roster)
      && financialRosterCrewIdentity(roster).startsWith('ID:') && selectedExport.current === recap.period;
  };
  const exportReady = exportCurrent();
  const pdf = () => run('pdf', () => downloadYearRecap(recap, ground, exportCurrent));
  const story = () => run('story', async () => {
    if (!exportCurrent()) return;
    const model = buildRecapShareModel(recap, ground);
    const { recapStoryPng } = await import('@/lib/recapStoryImage');
    const png = await recapStoryPng(model);
    if (exportCurrent()) await requestBlobDownload(png, `CrewCheck_Retrospectiva_${recap.period}_Stories.png`, { localOnly: true, isCurrent: exportCurrent });
  });

  return <section className="cc-recap" aria-label={`Retrospectiva de ${recap.title}`}>
    <div className="cc-recap-period">
      <div role="group" aria-label="Período">{([['Ano', false], ['Mês', true]] as const).map(([label, value]) => <button type="button" key={label} aria-pressed={monthly === value} onClick={() => { setMode(value ? 'month' : 'year'); choose(''); }}>{label}</button>)}</div>
      {options.length > 1 && <select aria-label={monthly ? 'Escolher o mês' : 'Escolher o ano'} value={period} onChange={(event) => choose(event.target.value)}>{options.map((value) => <option key={value} value={value}>{periodLabel(value).replace(' de ', ' ')}</option>)}</select>}
    </div>
    <div className="cc-recap-track" ref={track} tabIndex={0} aria-label="Cartões da retrospectiva" onScroll={(event) => { const node = event.currentTarget; setCard(Math.min(cards.length - 1, Math.round(node.scrollLeft / (node.clientWidth + 12)))); }}>
      {cards.map((entry) => <article key={entry.id} data-card={entry.id}>{entry.body}</article>)}
    </div>
    <nav aria-label="Trocar cartão">
      <button type="button" aria-label="Anterior" disabled={card === 0} onClick={() => go(card - 1)}><ChevronLeft aria-hidden="true"/></button>
      <span role="status" aria-label={`Cartão ${card + 1} de ${cards.length}`}>{cards.map((entry, index) => <i key={entry.id} data-on={index === card}/>)}</span>
      <button type="button" aria-label="Próximo" disabled={card === cards.length - 1} onClick={() => go(card + 1)}><ChevronRight aria-hidden="true"/></button>
    </nav>
    <div className="cc-recap-send">
      <button type="button" disabled={Boolean(busy)} onClick={telegram}><Send aria-hidden="true"/>{busy === 'telegram' ? 'Enviando…' : 'Telegram'}</button>
      <button type="button" disabled={Boolean(busy)} onClick={email}><Mail aria-hidden="true"/>{busy === 'email' ? 'Enviando…' : 'E-mail'}</button>
      <button type="button" disabled={Boolean(busy) || !exportReady} onClick={pdf}><FileDown aria-hidden="true"/>PDF</button>
    </div>
    <div className="cc-recap-social">
      <button type="button" disabled={Boolean(busy) || !exportReady} onClick={story}><ImageDown aria-hidden="true"/>{busy === 'story' ? 'Montando arte…' : 'Baixar arte Stories'}</button>
      <p className="cc-recap-note">PNG 1080 × 1920, sem nome, trajetos ou detalhes pessoais. Revise antes de compartilhar. Passageiros: indisponível sem configuração e ocupação verificáveis.</p>
      {!exportReady && <p className="cc-recap-note" role="status">Para baixar, confirme que a matrícula da escala corresponde à conta atual.</p>}
    </div>
    {recap.missingMonths.length > 0 && <p className="cc-recap-note">Sem escala de {recap.missingMonths.map((month) => monthName(month).toLowerCase()).join(', ')}. <button type="button" onClick={onAddRosters}>Adicionar escalas</button></p>}
  </section>;
}
