import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, FileDown, Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { archivedRosterByMonth } from '@/lib/archivedMonths';
import * as rosterDatabase from '@/lib/databaseClient';
import type { CrewRoster, RosterDay } from '@/lib/pdfParser';
import { listArchivedRosters } from '@/lib/rosterArchive';
import { buildYearRecap, countLabel, hoursLabel, monthName, recapDays, recapYears, type Ranking, type RecapPoint, type YearRecap as Recap } from '@/lib/yearRecap';
import { downloadYearRecap, sendYearRecapByEmail, sendYearRecapToTelegram } from '@/lib/yearRecapDelivery';
import './year-recap.css';

type Props = {
  roster: CrewRoster;
  pointOf: (airport: string) => RecapPoint | null;
  renderMap: (airports: Recap['airports'], segments: Recap['segments']) => ReactNode;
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
    <ol>{(all ? ranking.items : ranking.items.slice(0, TOP)).map((item, index) => <li key={item.label}>
      <b>{index + 1}</b>
      <span><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}<i aria-hidden="true" style={{ width: `${Math.max(3, item.count / most * 100)}%` }}/></span>
      <em>{countLabel(item.count, ranking.unit)}</em>
    </li>)}</ol>
    {ranking.items.length > TOP && <button type="button" className="cc-recap-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Ver todos (${ranking.items.length})`}</button>}
  </>;
}

/** Year in review, one ranking per card. Reads published rosters only; changes nothing. */
export function YearRecap({ roster, pointOf, renderMap, onAddRosters }: Props) {
  const [days, setDays] = useState<RosterDay[] | null>(null);
  const [base, setBase] = useState('');
  const [chosenYear, setChosenYear] = useState<number | null>(null);
  const [card, setCard] = useState(0);
  const [busy, setBusy] = useState('');
  const [account, setAccount] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const [now] = useState(brasiliaNow);

  useEffect(() => {
    const restart = () => { setDays(null); setAccount((value) => value + 1); };
    window.addEventListener('crewcheck:auth-changed', restart);
    return () => window.removeEventListener('crewcheck:auth-changed', restart);
  }, []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [history, archived] = await Promise.all([
        openRosterDisplayWindow(roster).catch(() => roster),
        listArchivedRosters().catch(() => []),
      ]);
      if (!alive) return;
      // A colleague's PDF kept in the archive must not enter this person's year.
      const crew = financialRosterCrewIdentity(roster);
      const months = archivedRosterByMonth(archived.filter((item) => !crew || !item.roster || financialRosterCrewIdentity(item.roster) === crew));
      setBase(roster.days?.length ? roster.base : months[months.length - 1]?.chosen.roster.base || '');
      setDays(recapDays(history.days || [], months));
    })();
    return () => { alive = false; };
  }, [roster, account]);

  const years = useMemo(() => recapYears(days || [], now.slice(0, 10)), [days, now]);
  const year = chosenYear && years.includes(chosenYear) ? chosenYear : years[0];
  const recap = useMemo(() => (days && year ? buildYearRecap(days, { year, now, base, pointOf }) : null), [days, year, now, base, pointOf]);

  if (!days) return <p className="cc-recap-note" role="status">Montando sua retrospectiva…</p>;
  if (!recap || !recap.totals.flights) return <article className="cz-empty-real"><h2>Ainda não há voos para mostrar</h2><p>Importe a escala ou adicione as escalas antigas.</p><button type="button" onClick={onAddRosters}>Adicionar escalas</button></article>;

  const { totals } = recap;
  const cards: Array<{ id: string; body: ReactNode }> = [
    { id: 'total', body: <>
      <h2>Meu {recap.year}</h2>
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
    { id: 'map', body: <><h2>Por onde passei</h2>{renderMap(recap.airports, recap.segments)}</> },
    ...recap.rankings.map((ranking) => ({ id: ranking.id, body: <RankingCard key={`${year}-${ranking.id}`} ranking={ranking}/> })),
    ...(recap.records.length ? [{ id: 'records', body: <><h2>Recordes</h2><dl className="cc-recap-records">{recap.records.map((record) => <div key={record.title}><dt>{record.title}</dt><dd>{record.value}<small>{record.detail}</small></dd></div>)}</dl></> }] : []),
  ];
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
  const pdf = () => run('pdf', () => downloadYearRecap(recap));

  return <section className="cc-recap" aria-label={`Retrospectiva de ${recap.year}`}>
    {years.length > 1 && <div className="cc-recap-years" role="group" aria-label="Ano">{years.map((value) => <button type="button" key={value} aria-pressed={value === year} onClick={() => { setChosenYear(value); setCard(0); track.current?.scrollTo({ left: 0 }); }}>{value}</button>)}</div>}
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
      <button type="button" disabled={Boolean(busy)} onClick={pdf}><FileDown aria-hidden="true"/>PDF</button>
    </div>
    {recap.missingMonths.length > 0 && <p className="cc-recap-note">Sem escala de {recap.missingMonths.map((month) => monthName(month).toLowerCase()).join(', ')}. <button type="button" onClick={onAddRosters}>Adicionar escalas</button></p>}
  </section>;
}
