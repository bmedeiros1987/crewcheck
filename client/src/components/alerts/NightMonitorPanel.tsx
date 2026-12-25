import { useMemo } from 'react';
import { analyzeNightMonitor } from '../../lib/complianceEngine';
import { consecutiveLevel, fullWindowAhead, windowLevel, type NightJourney, type NightLevel } from '../../lib/nightMonitor';
import { NIGHT_MONITOR_TEXT } from '../../lib/nightMonitorText';
import { formatCivilDateRanges, groupCivilDates } from '../../lib/alertDateRanges';
import { alertLocale } from '../../lib/alertExperienceText';
import { getSavedLanguage } from '../../lib/i18n';
import type { CrewRoster } from '../../lib/pdfParser';
import './night-monitor.css';

/** Always shown with the active roster, with or without alerts: the crew member sees what is being watched. */
export function NightMonitorPanel({ roster, now = Date.now() }: { roster: CrewRoster; now?: number }) {
  const language = getSavedLanguage(), copy = NIGHT_MONITOR_TEXT[language];
  const monitor = useMemo(() => { try { return analyzeNightMonitor(roster); } catch { return null; } }, [roster]);
  if (!monitor) return <section className="cc-night" aria-label={copy.title}><h2>{copy.title}</h2><p role="status">{copy.unavailable}</p></section>;

  const dates = (items: NightJourney[]) => formatCivilDateRanges(groupCivilDates(items.flatMap(item => item.nights)), language);
  const instant = (value: number) => new Intl.DateTimeFormat(alertLocale(), { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
  const streaks = monitor.runs.filter(run => run.length > 1), isolated = monitor.runs.filter(run => run.length === 1).flat();
  const streakTotal = streaks.reduce((sum, run) => sum + run.length, 0);
  const ahead = fullWindowAhead(monitor, now);
  const next = ahead && `${ahead.next.label ? `${ahead.next.label}, ` : ''}${ahead.next.reportProven ? copy.report : copy.start} ${instant(ahead.next.start)}`;
  const meter = (id: string, label: string, count: number, limit: number, level: NightLevel, when: string) =>
    <div className="cc-night-meter" data-night-meter={id} data-night-level={level}>
      <dt>{label}</dt><dd><strong>{copy.of(count, limit)}</strong><span>{copy.level[level]}</span>{when && <small>{when}</small>}</dd>
    </div>;
  const longest = monitor.runs.find(run => run.length === monitor.maxConsecutive) || [];
  return <section className="cc-night" aria-label={copy.title} data-night-monitor>
    <header><h2>{copy.title}</h2><span>{copy.active}</span></header>
    {ahead && next && <div className="cc-night-notice" role="status" data-night-notice={ahead.next.availability ? 'standby' : 'program'}>
      <h3>{copy.fullTitle}</h3><p>{(ahead.next.availability ? copy.fullStandby : copy.full)(dates(ahead.nights), next, instant(ahead.until))}</p>
    </div>}
    {monitor.journeys.length === 0 && <p>{copy.none}</p>}
    <dl>
      {meter('streak', copy.streakMeter, monitor.maxConsecutive, monitor.limits.maxConsecutive, consecutiveLevel(monitor), dates(longest))}
      {meter('window', copy.windowMeter, monitor.busiest?.nights.length || 0, monitor.limits.maxIn168h, windowLevel(monitor), dates(monitor.busiest?.nights || []))}
    </dl>
    {monitor.journeys.length > 0 && <ul className="cc-night-list">
      <li><strong>{copy.total}: {monitor.journeys.length}</strong></li>
      <li data-night-kind="streak"><strong>{copy.streaks}: {streakTotal}</strong>{streaks.map(run => <span key={run[0].journeyId}>{dates(run)}</span>)}</li>
      <li data-night-kind="isolated"><strong>{copy.isolated}: {isolated.length}</strong>{isolated.length > 0 && <span>{dates(isolated)}</span>}</li>
      {monitor.unplaced.length > 0 && <li data-night-kind="unplaced"><strong>{copy.unplaced}: {monitor.unplaced.length}</strong><span>{dates(monitor.unplaced)}</span></li>}
    </ul>}
    {monitor.untimed > 0 && <p>{copy.untimed(monitor.untimed)}</p>}
    <details><summary>{copy.rules}</summary><p>{copy.how(monitor.limits.resetAfterFreeHours)}</p><p>{copy.source}: <span lang="pt-BR">{monitor.legalReference}</span></p></details>
  </section>;
}
