import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Download, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CrewRoster } from '@/lib/pdfParser';
import { alertRosterOwned } from '@/lib/alertRosterOwnership';
import { captureAuthSession } from '@/lib/authClient';
import { requestBlobDownload } from '@/lib/blobDownload';
import { buildCanonicalRosterEvents } from '@/lib/canonicalRoster';
import { calendarICS, labels, selectCalendar, type Kind, type FlightTitle } from '@/lib/shareCalendar';
import { calendarArt } from '@/lib/shareCalendarArt';
import './share-calendar.css';

type Format = 'png' | 'pdf' | 'ics';
type Props = { roster: CrewRoster };
const kinds = Object.keys(labels) as Kind[];

export default function ShareCalendar({ roster }: Props) {
  const [open, setOpen] = useState(false);
  if (!alertRosterOwned(roster) || !Number.isInteger(roster.year) || roster.year < 1900
      || !Number.isInteger(roster.month) || roster.month < 1 || roster.month > 12) return null;
  const month = roster.year + '-' + String(roster.month).padStart(2,'0');
  return <details className="cc-share-cal" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><CalendarDays aria-hidden="true"/><span>Compartilhar calendário<small>Imagem, PDF ou agenda ICS</small></span><ChevronDown aria-hidden="true"/></summary>
    {open && <CalendarEditor key={month} roster={roster} month={month}/>}
  </details>;
}

function CalendarEditor({ roster, month }: Props & { month: string }) {
  const session = useMemo(() => captureAuthSession(), [roster]);
  const mounted = useRef(false);
  const currentRoster = useRef(roster);
  useEffect(() => {
    currentRoster.current = roster;
    mounted.current = true;
    return () => { mounted.current = false; };
  }, [roster]);
  const first = month + '-01';
  const last = new Date(Date.UTC(roster.year, roster.month, 0)).toISOString().slice(0,10);
  const [from,setFrom] = useState(first);
  const [until,setUntil] = useState(last);
  const [selected,setSelected] = useState<Kind[]>(kinds);
  const [title,setTitle] = useState<FlightTitle>('both');
  const [format,setFormat] = useState<Format>('png');
  const [busy, setBusy] = useState(false);
  const events = useMemo(() => buildCanonicalRosterEvents(roster), [roster]);
  const valid = from >= first && from <= until && until <= last;
  const { entries, omitted } = useMemo(() => selectCalendar(events, {
    from, until, kinds: valid ? selected : [], title,
  }), [events, from, until, selected, valid, title]);
  const art = useMemo(() => calendarArt(month, entries, from, until), [month,entries,from,until]);
  const [zoom,setZoom] = useState(false);
  const [rendered,setRendered] = useState<{ key: object; file: File | null; failed?: boolean }>();
  const key = useMemo(() => ({ format, art }), [format,art]);
  // Prepare locally before the tap so Web Share retains the user's activation.
  useEffect(() => {
    if (!entries.length) return;
    let current = true;
    const name = 'CrewCheck_' + from + '_' + until + '.' + format;
    async function prepare(): Promise<File> {
      if (format === 'ics') return new File([calendarICS(entries)], name, { type: 'text/calendar' });
      const img = new Image();
      img.src = art.src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = art.width;
      canvas.height = art.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(img,0,0);
      if (format === 'pdf') {
        const { jsPDF } = await import('jspdf');
        const pdf = new jsPDF({ orientation: art.width >= art.height ? 'landscape' : 'portrait', format: 'a4' });
        const w = pdf.internal.pageSize.getWidth(), h = pdf.internal.pageSize.getHeight();
        const scale = Math.min((w-12)/art.width,(h-12)/art.height);
        pdf.addImage(canvas.toDataURL('image/jpeg',0.97),'JPEG',(w-art.width*scale)/2,(h-art.height*scale)/2,art.width*scale,art.height*scale);
        return new File([pdf.output('blob')], name, { type:'application/pdf' });
      }
      const blob = await new Promise<Blob>((resolve,reject) => canvas.toBlob(b => b ? resolve(b) : reject(), 'image/png'));
      return new File([blob], name, { type:'image/png' });
    }
    void prepare().then(file => {
      if (current) setRendered({key,file});
    }).catch(() => { if (current) setRendered({key,file:null,failed:true}); });
    return () => { current=false; };
  }, [art, entries, from, until, format, key]);
  const file = entries.length && rendered?.key === key ? rendered.file : null;
  const native = Boolean(file && navigator.canShare?.({ files:[file] }) && typeof navigator.share === 'function');
  const isCurrent = () => mounted.current && currentRoster.current === roster && session.isCurrent() && alertRosterOwned(roster);
  async function deliver(share: boolean) {
    if (busy || !file) return;
    if (!isCurrent()) { toast.error('A escala mudou. Reabra o calendário.'); return; }
    setBusy(true);
    try {
      if (share && native) await navigator.share({title:'Escala CrewCheck', files:[file]});
      else await requestBlobDownload(file,file.name,{localOnly:true,isCurrent});
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') toast.error('Não foi possível entregar o arquivo. Tente baixar em outro formato.');
    } finally { if (mounted.current) setBusy(false); }
  }
  return <div className="cc-sc-editor">
    <div className="cc-sc-dates">
      <label>De<input type="date" min={first} max={last} value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Até<input type="date" min={first} max={last} value={until} onChange={e=>setUntil(e.target.value)}/></label>
    </div>
    <fieldset><legend>O que mostrar</legend>
      <div className="cc-sc-chips">{kinds.map(k=><button type="button" key={k} aria-pressed={selected.includes(k)}
        onClick={()=>setSelected(old=>old.includes(k)?old.filter(v=>v!==k):[...old,k])}>{labels[k]}</button>)}</div>
    </fieldset>
    <label>Identificação dos voos<select value={title} onChange={e=>setTitle(e.target.value as FlightTitle)}>
      <option value="both">Número e rota</option><option value="route">Só rota</option><option value="number">Só número</option>
    </select></label>
    <p role="status">{!valid?'Escolha um intervalo válido dentro do mês.':!entries.length?'Nenhum item disponível com estes filtros.':entries.length+(entries.length===1?' item':' itens')+' · Horários de Brasília'}
      {omitted>0 && ' Omitidos por dados incompletos ou horário incerto: '+omitted+'.'}</p>
    {entries.length>0 && <>
      <div className="cc-sc-preview" data-zoom={zoom}><button type="button" onClick={()=>setZoom(v=>!v)} aria-pressed={zoom} aria-label={zoom?'Reduzir prévia':'Ampliar prévia'}>
        <img src={art.src} alt="Calendário mensal. Consulte a lista abaixo para ver cada atividade."/>
      </button></div>
      <details><summary>Conferir atividades em lista</summary>
        {entries.map(v=><div key={v.uid} className="cc-sc-line"><b>{v.day.slice(8)}/{v.day.slice(5,7)}</b> {v.title} · {v.time}</div>)}
      </details>
    </>}
    <fieldset><legend>Formato</legend><div className="cc-sc-chips">{(['png','pdf','ics'] as const).map(f=>
      <button type="button" key={f} aria-pressed={format===f} onClick={()=>setFormat(f)}>{f==='png'?'Imagem':f.toUpperCase()}</button>)}</div></fieldset>
    <p>Folgas, férias e pernoites marcam a data da escala. A cópia não inclui nomes, hotéis, quartos, valores nem alarmes. Depois de enviada, não pode ser revogada. Para acesso temporário, use o link da escala.</p>
    {format==='ics' && <p>Arquivo avulso. Importar novamente pode duplicar eventos. Evite usar na agenda já sincronizada.</p>}
    {rendered?.key===key && rendered.failed && <p role="alert">Falha ao gerar o arquivo. Selecione outro formato.</p>}
    <div className="cc-sc-actions">
      {native && <button type="button" disabled={!file||busy} onClick={()=>deliver(true)}><Share2 size={18}/>Compartilhar</button>}
      <button type="button" disabled={!file||busy} onClick={()=>deliver(false)}><Download size={18}/>Baixar {format.toUpperCase()}</button>
    </div>
  </div>;
}
