import { isGroundLimitAlert, isGroundAlertIgnored, ignoreGroundAlert, restoreGroundAlerts, pendingLegacyGroundAlerts, applyLegacyGroundAlerts, GROUND_DISPOSITION_EVENT } from '../../lib/groundAlertDispositions';
import { useEffect, useRef, useState } from 'react';
import { CheckSquare, Square, MinusSquare, MailOpen, X } from 'lucide-react';
import { ALERT_READ_EVENT, alertReadKey, captureAlertReadScope, readAlertReads, saveAlertReads } from '../../lib/alertReadStore';
import { alertAccount, alertIsReviewed, complianceAlertIdentity, readAlertReviews, saveAlertReview } from '../../lib/alertReviewStore';
import { getSavedLanguage } from '../../lib/i18n';
import { alertText, alertHistoryDate, pendingAlertCopy } from '../../lib/alertExperienceText';
import { consumePendingNavigationContext, clearPendingNavigationContext } from '../../lib/navigationContext';
import type { CrewRoster } from '../../lib/pdfParser';
import './alert-center.css';
import { AlertDateEvidence, AlertDateSummary, alertRosterVersion } from './AlertDateEvidence';
import { formatCivilDate, parseCivilDate } from '../../lib/alertDateRanges';
import { alertRosterOwned } from '../../lib/alertRosterOwnership';
import { NightMonitorPanel } from './NightMonitorPanel';
import { ComplianceChecklist } from './ComplianceChecklist';
import type { ComplianceCheck } from '../../lib/complianceChecks';

export function AlertCenter({ alerts, roster, onImport, onChoose, pendingAnalysis = [], checks = [] }: { alerts: any[]; roster: CrewRoster; onImport(): void; onChoose(): void; pendingAnalysis?: any[]; checks?: readonly ComplianceCheck[] }) {
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState('');
  const [selection, setSelection] = useState<{ scope: string; keys: string[] }>({ scope: '', keys: [] });
  const [target, setTarget] = useState(() => consumePendingNavigationContext('alerts'));
  const targetRef = useRef<HTMLElement>(null);
  const pendingTargetRef = useRef<HTMLDetailsElement>(null);
  const language = getSavedLanguage(), copy = alertText(language), owner = alertAccount(), originalLanguage = language === 'pt';
  const historyDay = (value?: string) => { const date = parseCivilDate(value); return date ? formatCivilDate(date, language, true) : value || ''; };
  const ready = alertRosterOwned(roster);
  const items = (ready ? alerts : []).map(alert => ({ alert, identity: complianceAlertIdentity(alert, roster) }));
  const history = readAlertReviews();
  const ignoredItems = items.filter(item => isGroundAlertIgnored(item.identity));
  const legacyPending = ready ? pendingLegacyGroundAlerts(alerts, roster) : [];
  const pendingItems = (ready ? pendingAnalysis : []).map(alert => ({ alert, identity: complianceAlertIdentity(alert, roster) }));
  const readScope = ready ? captureAlertReadScope(roster) : null;
  const receipts = readAlertReads(readScope);
  const selectable = [...items.filter(item => !isGroundAlertIgnored(item.identity)), ...pendingItems];
  const selectableKeys = new Set(selectable.map(item => alertReadKey(item.identity, item.alert)));
  const selectionScope = readScope ? owner + ':' + readScope.epoch + ':' + alertRosterVersion(roster) : '';
  const chosen = new Set(selection.scope === selectionScope && selectionScope ? selection.keys.filter(key => selectableKeys.has(key)) : []);
  const unreadKeys = [...selectableKeys].filter(key => !receipts.has(key));
  const selectableUnread = unreadKeys.filter(key => chosen.has(key));
  const allSelected = selectableKeys.size > 0 && chosen.size === selectableKeys.size;
  function clearSelection() { setSelection({ scope: '', keys: [] }); }
  function selectKey(key: string, check: boolean) {
    if (!readScope?.isCurrent() || !selectableKeys.has(key)) return;
    const next = new Set(chosen); if (check) next.add(key); else next.delete(key);
    setSelection({ scope: selectionScope, keys: [...next] });
  }
  function selectAll() {
    if (!readScope?.isCurrent()) return;
    if (allSelected) clearSelection();
    else setSelection({ scope: selectionScope, keys: [...selectableKeys] });
  }
  function markReads(keys: string[]) {
    if (!readScope?.isCurrent()) return;
    const allowed = keys.filter(key => selectableKeys.has(key) && !receipts.has(key));
    if (!allowed.length) return;
    const saved = saveAlertReads(readScope, allowed);
    setStatus(saved ? copy.readStored : copy.failed);
    if (saved) clearSelection();
  }
  function readLabel(item: typeof items[number]) {
    const key = alertReadKey(item.identity, item.alert);
    const read = receipts.has(key);
    return <label className="cc-alert-select">
      <input type="checkbox" disabled={!readScope} checked={chosen.has(key)} onChange={event => selectKey(key, event.currentTarget.checked)} aria-label={copy.selectAlert + ': ' + (originalLanguage ? (item.alert.explain?.headline || item.alert.title || copy.analysis) : copy.analysis)}/>
      <span className="cc-alert-read-state" data-read={read}>{read ? copy.read : copy.unread}</span>
    </label>;
  }
  const targetValid = !target?.alertOwner || target.alertOwner === owner && target.alertRosterVersion === alertRosterVersion(roster);
  const isTarget = (item: typeof items[number]) => targetValid && item.identity.occurrence === target?.alertOccurrence && item.identity.version === target?.alertVersion;
  const currentTarget = target?.alertOccurrence ? [...items, ...pendingItems].find(isTarget) : null;
  useEffect(() => {
    const focusTarget = () => { const next = consumePendingNavigationContext('alerts'); if (next) setTarget(next); };
    const sync = () => setRevision(value => value + 1);
    window.addEventListener('crewcheck:set-view', focusTarget);
    window.addEventListener(GROUND_DISPOSITION_EVENT, sync);
    window.addEventListener('storage', sync);
    const readSync = () => { setStatus(''); sync(); };
    window.addEventListener(ALERT_READ_EVENT, readSync);
    const resetSelection = () => { clearSelection(); setStatus(''); sync(); };
    const accounts = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    for (const name of accounts) window.addEventListener(name, resetSelection);
    const storageAccount = (event: StorageEvent) => { if (!event.key || event.key === 'crewcheck_auth_token') resetSelection(); else if (event.key === 'crewcheck_auth_user') sync(); };
    window.addEventListener('storage', storageAccount);
    return () => { window.removeEventListener('crewcheck:set-view', focusTarget); window.removeEventListener(GROUND_DISPOSITION_EVENT, sync); window.removeEventListener('storage', sync); window.removeEventListener(ALERT_READ_EVENT, readSync); for (const name of accounts) window.removeEventListener(name, resetSelection); window.removeEventListener('storage', storageAccount); };
  }, []);
  useEffect(() => { if (currentTarget) { const element = pendingTargetRef.current || targetRef.current; element?.focus({ preventScroll: true }); element?.scrollIntoView({ block: 'center' }); } }, [target?.alertOccurrence, target?.alertVersion, currentTarget?.identity.occurrence, currentTarget?.identity.version]);
  function mark(item: typeof items[number]) {
    const ok = saveAlertReview({ ...item.identity, state: 'reviewed', title: item.alert.explain?.headline || item.alert.title, date: item.alert.date, category: 'compliance' }, owner);
    setStatus(ok ? copy.stored : copy.failed); setRevision(value => value + 1);
  }
  function groundAction(action: () => boolean) { setStatus(action() ? copy.stored : copy.failed); setRevision(value => value + 1); }
  function renderItem(item: typeof items[number]) { const { alert, identity } = item; const explain = originalLanguage ? alert.explain : undefined; const disposition = history.find(row => row.occurrence === identity.occurrence && row.version === identity.version); const reviewed = disposition?.state === 'reviewed'; const ignored = isGroundAlertIgnored(identity); const selected = currentTarget?.identity.occurrence === identity.occurrence;
      const receipt = alertReadKey(identity, alert);
      return <article className="cc-alert-card" data-alert-read={ignored ? undefined : receipts.has(receipt)} data-alert-bulk-selected={chosen.has(receipt)} key={identity.occurrence + identity.version} tabIndex={-1} ref={selected ? targetRef : undefined} data-alert-occurrence={identity.occurrence} data-ground-ignored={ignored || undefined} data-alert-version={identity.version} data-alert-selected={selected}>
        <header>{!ignored && readLabel(item)}<h2>{originalLanguage ? explain?.headline || alert.title : copy.analysis}</h2><span>{ignored ? copy.ignoredGround : disposition?.state === 'dismissed' ? copy.dismissed : reviewed ? copy.reviewed : copy.review}</span></header>
        {(!explain || alert.dateEvidence?.length > 0) && <AlertDateSummary alert={alert}/>}
        <p>{originalLanguage ? explain?.fact || alert.description : copy.reviewHint}</p>
        {explain && <dl className="cc-alert-explain">{explain.programming && <div><dt>Programação</dt><dd>{explain.programming}</dd></div>}{explain.rule && <div><dt>Regra</dt><dd>{explain.rule}</dd></div>}</dl>}
        <details open={selected || undefined}><summary>{copy.details}</summary>{explain && <p>{alert.description}</p>}{!originalLanguage && <div lang="pt-BR"><strong>{copy.original}: {alert.title}</strong><p>{alert.description}</p></div>}{alert.details && <p lang={originalLanguage ? undefined : 'pt-BR'}>{alert.details}</p>}{alert.evidence && <p lang={originalLanguage ? undefined : 'pt-BR'}>{alert.evidence}</p>}{alert.legalReference && !explain && <p lang={originalLanguage ? undefined : 'pt-BR'}>{alert.legalReference}</p>}<AlertDateEvidence alert={alert} roster={roster}/></details>
        <div className="cc-alert-actions">{isGroundLimitAlert(alert) && !ignored && <button type="button" onClick={() => groundAction(() => ignoreGroundAlert(alert, roster, owner))}>{copy.ignoreGround}</button>}{!ignored && <button type="button" disabled={reviewed || !owner} onClick={() => mark(item)}>{reviewed ? copy.reviewed : copy.mark}</button>}<button type="button" onClick={() => { clearPendingNavigationContext(); window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'regulation' })); }}>{copy.reference}</button></div>
      </article>;
  }
  return <section className="cc-alert-center" data-review-revision={revision}>
    <div className="cz-panel-head"><h1>{copy.alerts}</h1><p>{copy.saved}</p></div>
    {readScope && selectableKeys.size > 0 && <div className="cc-alert-mail-controls" role="group" aria-label={copy.selectAlert}>
      <div className="cc-alert-mail-summary"><strong aria-live="polite">{unreadKeys.length} {copy.unreadCount}</strong><span>{copy.readNote}</span></div>
      <div className="cc-alert-mail-actions">
        <button type="button" data-inbox-icon-only="true" onClick={selectAll} aria-label={allSelected ? copy.clearSelection : copy.selectAll} title={allSelected ? copy.clearSelection : copy.selectAll} aria-pressed={allSelected}>{allSelected ? <CheckSquare aria-hidden="true" size={20}/> : chosen.size ? <MinusSquare aria-hidden="true" size={20}/> : <Square aria-hidden="true" size={20}/>}</button>
        {chosen.size > 0 ? <>
          <span className="cc-alert-mail-count" aria-live="polite">{chosen.size} {copy.selectedCount}</span>
          <button type="button" onClick={() => markReads(selectableUnread)} disabled={!selectableUnread.length}><MailOpen size={20} aria-hidden="true"/><span>{copy.markRead}</span></button>
          {!allSelected && <button type="button" data-inbox-icon-only="true" aria-label={copy.clearSelection} title={copy.clearSelection} onClick={clearSelection}><X size={20} aria-hidden="true"/></button>}
        </> : <button type="button" onClick={() => markReads(unreadKeys)} disabled={!unreadKeys.length}><MailOpen size={20} aria-hidden="true"/><span>{copy.markAllRead}</span></button>}
      </div>
    </div>}
    {ready && roster.days?.length > 0 && <NightMonitorPanel roster={roster}/>}
    {targetValid && target?.alertOccurrence && !currentTarget && <p role="status">{copy.missing}</p>}
    {!roster.days?.length && <article className="cc-alert-card"><h2>{copy.noRoster}</h2><div className="cc-alert-actions"><button type="button" onClick={onImport}>{copy.import}</button><button type="button" onClick={onChoose}>{copy.choose}</button></div></article>}
    {roster.days?.length > 0 && !ready && <p role="status">{copy.pending}</p>}
    {ready && pendingAnalysis.length > 0 && <section role="status"><p>{copy.pending}</p>{pendingItems.map(({ alert: pending, identity }) => { const localized = pendingAlertCopy(pending, language, historyDay); const receipt = alertReadKey(identity, pending); return <div className="cc-alert-pending-read" key={identity.occurrence + identity.version} data-alert-read={receipts.has(receipt)} data-alert-bulk-selected={chosen.has(receipt)}>{readLabel({ alert: pending, identity })}<details tabIndex={-1} ref={isTarget({ alert: pending, identity }) ? pendingTargetRef : undefined} open={isTarget({ alert: pending, identity }) || undefined} data-alert-selected={isTarget({ alert: pending, identity })} data-alert-code={pending.code || undefined}><summary>{localized ? localized.title : originalLanguage ? pending.title || copy.details : copy.details}</summary><AlertDateSummary alert={pending}/>{localized ? <p>{localized.description}</p> : <p lang="pt-BR">{pending.description}</p>}{localized ? <p>{localized.details}</p> : pending.details && <p lang="pt-BR">{pending.details}</p>}{pending.evidence && <p lang="pt-BR" data-alert-provenance="roster">{pending.evidence}</p>}<AlertDateEvidence alert={pending} roster={roster}/></details></div>; })}</section>}
    {roster.days?.length > 0 && ready && !items.length && !pendingAnalysis.length && <p>{copy.noAlerts}</p>}
    {legacyPending.length > 0 && <article className="cc-alert-card" role="status"><p>{copy.legacyGroundNotice}</p><div className="cc-alert-actions"><button type="button" onClick={() => groundAction(() => applyLegacyGroundAlerts(alerts, roster, owner))}>{copy.applyLegacyGround}</button></div></article>}
    {items.filter(item => !isGroundAlertIgnored(item.identity)).map(renderItem)}
    {ignoredItems.length > 0 && <section className="cc-alert-card cc-ground-ignored"><details open={ignoredItems.some(item => item === currentTarget) || undefined}><summary>{copy.ignoredGround} ({ignoredItems.length})</summary>{ignoredItems.map(renderItem)}</details><div className="cc-alert-actions"><button type="button" onClick={() => groundAction(() => restoreGroundAlerts(roster, owner))}>{copy.restoreGround}</button></div></section>}
    {ready && roster.days?.length > 0 && <ComplianceChecklist checks={checks}/>}
    {status && <p role="status">{status}</p>}
    {history.length > 0 && <details className="cc-alert-history"><summary>{copy.history} ({history.length})</summary>{history.slice().reverse().map(row => <article key={row.occurrence + row.version}><strong>{row.title}</strong><p>{historyDay(row.date)}{row.date ? ' · ' : ''}{row.state === 'dismissed' ? copy.dismissed : copy.reviewed}</p><time dateTime={row.at}>{alertHistoryDate(row.at)}</time></article>)}</details>}
  </section>;
}
