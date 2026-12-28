import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import { requestBlobDownload } from '@/lib/blobDownload';
import { parsePDF, type RosterDay } from '@/lib/pdfParser';
import { archiveRosterFiles, deleteArchivedRoster, listArchivedRosters, listRemovedRosters, readArchivedPdf, restoreRemovedRoster, retryRefusedRosters, syncRosterArchive, type ArchivedRoster, type ArchiveReport, type ArchiveSync } from '@/lib/rosterArchive';
import './roster-archive-panel.css';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function periodLabel(item: ArchivedRoster): string {
  if (!item.year || !item.month) return 'Período não identificado';
  const label = new Date(item.year, item.month - 1, 1, 12).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function reportLabel(report: ArchiveReport): string {
  return [
    plural(report.added, 'escala arquivada', 'escalas arquivadas'),
    report.duplicates ? plural(report.duplicates, 'já estava no arquivo', 'já estavam no arquivo') : '',
    report.unread ? plural(report.unread, 'guardada sem leitura', 'guardadas sem leitura') : '',
  ].filter(Boolean).join(' · ');
}
function dayLabel(day: RosterDay): string {
  const legs = (day.legs || []).map((leg) => `${leg.flightNumber} ${leg.origin}–${leg.destination} ${leg.departureTime}–${leg.arrivalTime}`);
  return legs.length ? legs.join(' · ') : [day.pairingCode || day.type, day.dutyReport && day.dutyDebrief ? `${day.dutyReport}–${day.dutyDebrief}` : ''].filter(Boolean).join(' ');
}

function syncLabel(sync: ArchiveSync): string {
  if (!sync.account) return 'Cópia na conta indisponível agora. As escalas estão salvas neste dispositivo.';
  if (sync.missing) return `${plural(sync.missing, 'escala da conta ainda não chegou', 'escalas da conta ainda não chegaram')} a este dispositivo. Abra de novo para tentar outra vez.`;
  const local = [
    sync.pending ? `${plural(sync.pending, 'escala ainda está', 'escalas ainda estão')} só neste dispositivo.` : '',
    sync.blocked.pdf ? `${plural(sync.blocked.pdf, 'escala passa de 4 MB e fica', 'escalas passam de 4 MB e ficam')} só neste dispositivo.` : '',
    sync.blocked.reading ? `${plural(sync.blocked.reading, 'escala tem dados demais para a conta e fica', 'escalas têm dados demais para a conta e ficam')} só neste dispositivo.` : '',
    sync.blocked.request ? `${plural(sync.blocked.request, 'escala passou do limite de envio da conta e fica', 'escalas passaram do limite de envio da conta e ficam')} só neste dispositivo.` : '',
  ].filter(Boolean).join(' ');
  return local || 'Salvas na sua conta. Aparecem em todos os seus dispositivos.';
}

/** History only: nothing here opens, activates or announces a roster. */
export function RosterArchivePanel() {
  const [items, setItems] = useState<ArchivedRoster[]>([]);
  const [apart, setApart] = useState<ArchivedRoster[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [report, setReport] = useState<ArchiveReport | null>(null);
  const [error, setError] = useState('');
  const [sync, setSync] = useState<ArchiveSync | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++reading.current;
    try {
      const show = async () => { const next = await listArchivedRosters({ sync: false }), removed = await listRemovedRosters(); if (ticket === reading.current) { setItems(next); setApart(removed); } };
      await show();
      const synced = await syncRosterArchive();
      if (ticket !== reading.current) return;
      setSync(synced);
      await show();
    } catch (reason) {
      if (ticket !== reading.current) return;
      setItems([]); setApart([]);
      if ((reason as { code?: string })?.code !== 'STALE_SESSION') setError(reason instanceof Error ? reason.message : 'Não consegui ler o arquivo.');
    }
  }, []);
  useEffect(() => {
    const restart = () => { setItems([]); setApart([]); setSync(null); setReport(null); setError(''); void reload(); };
    void reload();
    window.addEventListener('crewcheck:auth-changed', restart);
    return () => { reading.current += 1; window.removeEventListener('crewcheck:auth-changed', restart); };
  }, [reload]);

  async function run(action: () => Promise<void>) {
    setError('');
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não consegui concluir.'); }
  }
  const add = (files: File[]) => run(async () => {
    setReport(null);
    setProgress('Lendo arquivos…');
    try { setReport(await archiveRosterFiles(files, parsePDF, (done, total) => setProgress(`Arquivando ${Math.min(done + 1, total)} de ${total}…`))); }
    finally { setProgress(null); await reload(); }
  });
  const download = (item: ArchivedRoster) => run(async () => { requestBlobDownload(await readArchivedPdf(item.sha256), item.fileName); });
  const remove = (item: ArchivedRoster) => run(async () => {
    if (!window.confirm(`Remover "${item.fileName}" do arquivo de escalas antigas?`)) return;
    await deleteArchivedRoster(item.sha256);
    await reload();
  });

  const retry = () => run(async () => { try { await retryRefusedRosters(); } finally { await reload(); } });
  const restore = (item: ArchivedRoster) => run(async () => {
    try { await restoreRemovedRoster(item.sha256); } finally { await reload(); }
  });

  return <section className="cc-roster-archive" aria-labelledby="cc-roster-archive-title">
    <header><Archive aria-hidden="true"/><div><h2 id="cc-roster-archive-title">Escalas antigas</h2><p>Só para consulta. Não muda a escala ativa, o calendário, o Telegram nem os avisos.</p>{sync && <p className="cc-roster-archive-sync" role="status">{syncLabel(sync)}</p>}</div></header>
    <input ref={input} hidden multiple type="file" accept=".pdf,.zip,application/pdf,application/zip" onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void add(files); }}/>
    <button type="button" className="primary" disabled={progress !== null} onClick={() => input.current?.click()}><Upload aria-hidden="true"/> {progress || 'Adicionar PDFs ou ZIP'}</button>
    {sync && sync.refused > 0 && <button type="button" disabled={progress !== null} onClick={() => void retry()}><RotateCcw aria-hidden="true"/> Tentar enviar de novo</button>}
    <div role="status">
      {report && <p>{reportLabel(report)}</p>}
      {report?.rejected.map((entry, index) => <p key={index}>{entry.fileName}: {entry.reason}</p>)}
      {error && <p>{error}</p>}
    </div>
    {items.length > 0 && <ul>{items.map((item) => <li key={item.sha256}>
      <details>
        <summary><strong>{periodLabel(item)}</strong><small>{item.fileName}</small></summary>
        {item.roster ? <ol>{item.roster.days.map((day, index) => <li key={index}><b>{day.date}</b> <span>{dayLabel(day)}</span></li>)}</ol>
          : <p>Não consegui ler este PDF. O original está guardado.</p>}
        <div><button type="button" onClick={() => void download(item)}><Download aria-hidden="true"/> Baixar PDF</button><button type="button" disabled={progress !== null} onClick={() => void remove(item)}><Trash2 aria-hidden="true"/> Remover</button></div>
      </details>
    </li>)}</ul>}
    {apart.length > 0 && <div className="cc-roster-archive-apart" role="group" aria-labelledby="cc-roster-archive-apart-title">
      <h3 id="cc-roster-archive-apart-title">Removidas em outro dispositivo</h3>
      <p>Estas cópias estão só aqui. Não entram no histórico, nos gráficos nem na sua conta, a menos que você restaure.</p>
      {apart.map((item) => <article key={item.sha256}>
        <strong>{periodLabel(item)}</strong><small>{item.fileName}</small>
        <div><button type="button" disabled={progress !== null} onClick={() => void restore(item)}><RotateCcw aria-hidden="true"/> Restaurar</button><button type="button" onClick={() => void download(item)}><Download aria-hidden="true"/> Baixar PDF</button><button type="button" disabled={progress !== null} onClick={() => void remove(item)}><Trash2 aria-hidden="true"/> Remover daqui</button></div>
      </article>)}
    </div>}
  </section>;
}
