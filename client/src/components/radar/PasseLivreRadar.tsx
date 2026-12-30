import { useEffect, useRef, useState } from 'react';
import { Camera, Check, ChevronDown, ClipboardList, ExternalLink, Pencil, Plus, Ticket, Trash2, X } from 'lucide-react';
import { captureAuthSession } from '@/lib/authClient';
import { recognizeStayScreenshot } from '@/lib/stayScreenshotOcr';
import { parsePasseLivre } from '@shared/passeLivreImport.mjs';
import { alternative, blank, change, check, group, identity, loadOptions, localMinute, merge, PORTAL,
  shortDate, storageKey, type Draft, type Option, type Source } from './passeLivrePlan';
import './passeLivre.css';

type Session = ReturnType<typeof captureAuthSession>;
type Step = 'list' | 'add' | 'paste' | 'review';

function recordedAt(time:number) {
  return new Date(time).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
}

function openPortal(event: React.MouseEvent<HTMLAnchorElement>) {
  const native = (window as Window & { AndroidCrewCheckNative?: {openExternal?: (url:string) => boolean} }).AndroidCrewCheckNative;
  try { if (native?.openExternal?.(PORTAL)) event.preventDefault(); } catch { /* Keep the fixed link. */ }
}

export function PasseLivreRadar() {
  const [session, setSession] = useState<Session | null>(() => captureAuthSession());
  useEffect(() => {
    const clear = () => setSession(null);
    const sync = () => setSession(captureAuthSession());
    const changed = (event: StorageEvent) => {
      if (!event.key || ['crewcheck_auth_token','crewcheck_auth_user'].includes(event.key)) sync();
    };
    window.addEventListener('crewcheck:auth-will-change', clear);
    window.addEventListener('crewcheck:auth-expired', clear);
    window.addEventListener('crewcheck:auth-changed', sync);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('crewcheck:auth-will-change', clear);
      window.removeEventListener('crewcheck:auth-expired', clear);
      window.removeEventListener('crewcheck:auth-changed', sync);
      window.removeEventListener('storage', changed);
    };
  }, []);
  if (!session?.token || !session.owner || session.owner === 'local' || !session.isCurrent()) return null;
  return <Plan key={session.owner} session={session}/>;
}

function Plan({session}: {session: Session}) {
  const [initial] = useState(() => {
    try { return loadOptions(localStorage, session.owner); } catch { return null; }
  });
  const [items,setItems] = useState<Option[]>(initial || []);
  const [open,setOpen] = useState(false);
  const [step,setStep] = useState<Step>('list');
  const [drafts,setDrafts] = useState<Draft[]>([]);
  const [primaryIndex,setPrimaryIndex] = useState(-1);
  const [folded,setFolded] = useState<boolean[]>([]);
  const [source,setSource] = useState<Source>('search');
  const [editing,setEditing] = useState<Option>();
  const [paste,setPaste] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [now,setNow] = useState(Date.now);
  const [remove,setRemove] = useState('');
  const [filter,setFilter] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const task = useRef<AbortController | null>(null);
  const heading = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener('focus',tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus',tick); task.current?.abort(); };
  }, [session]);

  function reset() {
    task.current?.abort(); task.current = null;
    setStep('list'); setBusy(false); setMessage(''); setPaste(''); setDrafts([]); setFolded([]);
    setPrimaryIndex(-1); setEditing(undefined); setRemove('');
  }
  function goTop() {
    heading.current?.scrollIntoView?.({block:'nearest'});
  }
  function persist(next: Option[], notice: string) {
    if (!session.isCurrent() || !initial) return;
    try {
      const current = loadOptions(localStorage, session.owner);
      if (JSON.stringify(current) !== JSON.stringify(items)) {
        setItems(current); reset(); setMessage('Sua lista mudou em outra janela. Confira os voos e tente novamente.'); return;
      }
      if (next.length) localStorage.setItem(storageKey(session.owner),JSON.stringify(next));
      else localStorage.removeItem(storageKey(session.owner));
    } catch { setMessage('Não foi possível salvar neste aparelho. Confira o espaço disponível.'); return; }
    if (step === 'review' || !next.some(row => group(row) === filter)) setFilter('');
    setItems(next); reset(); setMessage(notice);
  }
  function save() {
    try {
      const next = merge(items, drafts, source, editing);
      const pick = check(drafts[primaryIndex]);
      const chosen = pick && next.find(row => identity(row) === identity(pick));
      if (chosen?.full) {
        setMessage('Esse voo está marcado como lotado. Desmarque a escolha de principal ou desfaça “Lotou” na lista.');
        return;
      }
      persist(chosen ? change(next,chosen,'select') : next, editing ? 'Voo atualizado no Radar.'
        : chosen ? chosen.flight+' é o principal no Radar. '+(source === 'mine' ? 'Sua reserva na LATAM continua igual.' : 'A reserva é feita no Passe Livre.')
        : 'Voos salvos neste aparelho. A escolha no Radar não emite uma reserva.');
      goTop();
    } catch (error) { setMessage((error as Error).message); }
  }
  function act(item: Option, action: Parameters<typeof change>[2]) {
    const next = change(items,item,action);
    const suggestion = action === 'full' ? alternative(next,item,Date.now()) : null;
    const notice = action === 'full'
      ? suggestion ? 'Confira o '+suggestion.flight+' das '+suggestion.departure+' no Passe Livre.'
        : 'Sem outra sugestão para mais tarde neste trecho. Confira os voos no Passe Livre.'
      : action === 'select' ? item.flight+' é o principal deste trecho. Confirme sua reserva no portal.'
      : action === 'undo' ? 'Marcação de lotado removida.' : 'Removido apenas do Radar.';
    persist(next, notice);
  }
  function review(text:string, result = parsePasseLivre(text)) {
    setPaste('');
    if (!result.rows.length) {
      setStep('add');
      setMessage(/n[aã]o tem voos ativos/i.test(text) ? 'A captura mostra a lista de ativos vazia. Você pode importar os resultados de uma busca.'
        : result.active ? 'Confira se a captura mostra um passe ativo e direto, com partida, chegada e a linha Trecho 1.'
        : /realizada com sucesso/i.test(text) ? 'A tela de sucesso não mostra o trecho. Use a confirmação do voo ou Meus Voos.'
        : 'Não identifiquei um voo direto. Recorte a captura ou digite os dados.');
      return;
    }
    const rows = result.rows.map((d:Draft) => ({...blank(), ...d}));
    if (result.active) setSource('mine');
    setDrafts(rows);
    setFolded(rows.map((d:Draft) => Boolean(check(d))));
    setPrimaryIndex(result.suggested ? 0 : -1);
    setStep('review');
    setMessage(result.skipped ? 'Alguns trechos ficaram de fora. Confira cada voo antes de salvar.'
      : result.active ? 'Passe ativo na captura. O total em stand by não indica sua posição na fila.'
      : result.suggested ? 'Confira a escolha de voo principal. Salvar aqui não emite o passe.'
      : /consultando/i.test(text) ? 'A LATAM ainda consultava os assentos. Você pode salvar os horários e atualizar a contagem depois.' : '');
  }
  async function read(file: File) {
    if (!session.isCurrent()) return;
    task.current?.abort();
    const job = new AbortController();
    task.current = job;
    setBusy(true); setMessage('');
    try {
      const {text} = await recognizeStayScreenshot(file,{signal:job.signal, sparse:source === 'search',
        cardWidth:source === 'mine' ? 900 : undefined});
      const result = parsePasseLivre(text);
      const first = result.rows[0];
      // A small icon can merge into the standby count. Retry just that field
      // at a second scale, only for a single matching active pass.
      if (result.active && result.rows.length === 1 && first.standby === undefined && /stand[ -]*by/i.test(text)
          && task.current === job && !job.signal.aborted && session.isCurrent()) {
        try {
          const retry = await recognizeStayScreenshot(file,{signal:job.signal, cardWidth:800});
          const again = parsePasseLivre(retry.text);
          const other = again.rows[0];
          if (again.active && again.rows.length === 1 && !again.skipped && other.standby !== undefined
            && identity(first) === identity(other) && first.arrival === other.arrival && first.seats === other.seats)
            first.standby = other.standby;
        } catch { /* Keep the original itinerary if the optional count is unreadable. */ }
      }
      if (task.current === job && !job.signal.aborted && session.isCurrent()) review(text,result);
    } catch {
      if (task.current === job && !job.signal.aborted && session.isCurrent())
        setMessage('Não consegui ler a imagem. Use PNG, JPG ou WebP de até 10 MB, cole o texto ou digite o voo.');
    } finally {
      if (task.current === job) { task.current = null; setBusy(false); }
    }
  }
  function edit(d: Draft, n:number) {
    setMessage('');
    setDrafts(rows => rows.map((row,i) => n === i ? d : row));
  }

  const groups = new Map<string, Option[]>();
  for (const row of items) {
    const key = group(row);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(row);
  }
  const principal = items.find(row => {
    if (!row.selected) return false;
    const local = localMinute(row.origin,now);
    return local && row.date+'T'+row.departure > local;
  });
  const active = groups.has(filter) ? filter : '';
  const summary = principal ? principal.flight+' · '+principal.origin+' → '+principal.destination+' · '+principal.departure
    : items.length ? items.length+' '+(items.length === 1 ? 'voo salvo' : 'voos salvos') : 'Escolha seu voo e guarde alternativas';
  const portal = <a href={PORTAL} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={openPortal}>
    Abrir Passe Livre <ExternalLink size={16} aria-hidden="true"/>
  </a>;
  return <section className="cc-passe" aria-label="Passe Livre">
    <button type="button" ref={heading} className="pl-summary" aria-expanded={open}
      onClick={() => { if (open) reset(); setOpen(!open); setNow(Date.now()); }}>
      <span className="pl-icon"><Ticket size={23} aria-hidden="true"/></span>
      <span><strong>Passe Livre</strong><small>{summary}</small></span>
      <ChevronDown aria-hidden="true" size={20}/>
    </button>
    {open && <div className="pl-body">
      {!initial ? <p role="alert">Lista indisponível neste aparelho. Nenhum dado foi alterado.</p> : <>
      {step === 'list' && <>
        <div className="pl-actions">
          <button type="button" className="pl-primary" onClick={() => {reset(); setSource('search'); setStep('add');}}>
            <Plus size={18}/>Nova busca
          </button>
          <button type="button" onClick={() => {reset(); setSource('mine'); setStep('add');}}>
            <ClipboardList size={17}/>Meus Voos
          </button>
        </div>
        <p className="pl-help">Os assentos refletem a consulta que você trouxe. A emissão do passe não garante o embarque.</p>
      </>}
      {message && <p role="status" className="pl-feedback">{message}</p>}
      {step === 'list' && groups.size > 1 && <label>Trecho e data
        <select value={active} onChange={e => {setFilter(e.target.value); setMessage(''); setRemove('');}}>
          <option value="">Todos os trechos salvos</option>
          {Array.from(groups.entries()).map(([key,[row]]) => <option key={key} value={key}>
            {row.origin} → {row.destination} · {shortDate(row.date)}
          </option>)}
        </select>
      </label>}
      {step === 'list' && Array.from(groups.entries()).filter(([key]) => !active || key === active).map(([key,rows]) => {
        const first = rows[0];
        const chosen = rows.find(row => row.selected);
        const local = localMinute(first.origin,now);
        const firstFull = rows.find(r => r.full);
        const next = !chosen && firstFull ? alternative(rows,firstFull,now) : null;
        return <div className="pl-group" key={key}>
          <div className="pl-route"><strong>{first.origin} → {first.destination}</strong><span>{shortDate(first.date)}</span></div>
          {rows.map(row => {
            const id = identity(row);
            const passed = local && row.date+'T'+row.departure <= local;
            return <article key={id} data-principal={row.selected} aria-label={row.flight+' '+row.origin+' '+row.destination}>
              <div className="pl-line">
                <strong>{row.departure}{row.arrival && <span> – {row.arrival}</span>}</strong>
                <span>{row.flight}</span>
                <div className="pl-tools">
                  <button type="button" aria-label={'Editar '+row.flight} onClick={() => {
                    reset(); setSource(row.source); setEditing(row); setDrafts([row]); setStep('review'); goTop();
                  }}><Pencil size={16}/></button>
                  <button type="button" aria-label={'Remover '+row.flight} onClick={() => setRemove(id)}><Trash2 size={16}/></button>
                </div>
              </div>
              <small>{row.source === 'mine' ? 'Meus Voos' : 'Opção de busca'}{row.gate && ' · Portão '+row.gate+' informado por você'}</small>
              {row.seats !== undefined && row.seatsReadAt ? <small className="pl-seats">
                <strong>{row.seats === 1 ? '1 assento' : row.seats+' assentos'}</strong>
                {' · Registro de '+recordedAt(row.seatsReadAt)}
              </small> : <small>Assentos sem informação</small>}
              {row.standby !== undefined && row.standbyReadAt && <small className="pl-seats">
                <strong>{row.standby} em stand by</strong>
                {' · Registro de '+recordedAt(row.standbyReadAt)}
              </small>}
              {passed && <small>Horário previsto já passou</small>}
              {next === row && <strong className="pl-pick">Próxima opção salva</strong>}
              <div className="pl-actions">
                {remove === id ? <>
                  <button type="button" onClick={() => act(row,'remove')}>Retirar do Radar</button>
                  <button type="button" onClick={() => setRemove('')}>Manter</button>
                </> : row.full ? <>
                  <span>Marcado como lotado</span>
                  <button type="button" onClick={() => act(row,'undo')}>Desfazer</button>
                </> : <>
                  {row.selected ? <strong className="pl-pick"><Check size={17}/>Principal</strong>
                    : <button type="button" className={next === row ? 'pl-primary' : ''} onClick={() => act(row,'select')}>Escolher</button>}
                  <button type="button" onClick={() => act(row,'full')}>Lotou</button>
                </>}
              </div>
            </article>;
          })}
        </div>;
      })}
      {step === 'list' && items.length > 0 && <>{portal}<small>Horários locais informados. Sem atualização automática de portão, lotação ou reserva.</small></>}
      {step === 'add' && <>
        <h3>{source === 'mine' ? 'Importar de Meus Voos' : 'Comparar voos de passe'}</h3>
        <p>{source === 'mine' ? 'Em Meus Voos, abra Ativos. Capture o cartão com partida, chegada, a linha Trecho 1 e as contagens.'
          : 'Em Nova Reserva, pesquise a rota e espere a contagem de assentos. Capture a lista com a data antes de selecionar o voo, para guardar as alternativas.'}</p>
        {source === 'search' && <small>Se já escolheu, use a tela do voo selecionado ou a de confirmação. As outras opções salvas ficam no Radar.</small>}
        {portal}
        <small>Oculte nome, código de reserva, bilhete e QR Code. A leitura é feita no aparelho.</small>
        <input type="file" hidden ref={file} accept="image/png,image/jpeg,image/webp" aria-label="Captura do Passe Livre"
          onChange={event => { const image = event.currentTarget.files?.[0]; event.currentTarget.value=''; if (image) void read(image); }}/>
        {busy ? <p role="status">Lendo a captura no aparelho…</p> : <div className="pl-actions">
          <button type="button" className="pl-primary" onClick={() => file.current?.click()}><Camera size={17}/>Ler captura</button>
          <button type="button" onClick={() => { setMessage(''); setStep('paste'); }}>Colar texto</button>
          <button type="button" onClick={() => { setMessage(''); setDrafts([blank()]); setStep('review'); }}>Digitar voo</button>
        </div>}
      </>}
      {step === 'paste' && <>
        <label>Trechos do Passe Livre
          <textarea value={paste} rows={5} maxLength={20000} autoComplete="off" spellCheck={false}
            placeholder="Cole os voos com origem, destino, data e horários." onChange={e => setPaste(e.target.value)}/>
        </label>
        <button type="button" className="pl-primary" disabled={!paste.trim()} onClick={() => review(paste)}>Conferir voos</button>
      </>}
      {step === 'review' && <>
        <h3>{editing ? 'Editar voo' : 'Confira os dados'}</h3>
        <small>{source === 'mine' ? 'Use os horários locais. As alternativas salvas continuam no Radar.'
          : 'Use a data de saída e os horários locais. Salve os voos juntos para ter alternativas.'}</small>
        {drafts.map((d,n) => <fieldset key={n}>
          <legend>{drafts.length > 1 ? 'Voo '+(n+1) : 'Trecho'}</legend>
          {folded[n] && <div className="pl-copy pl-preview">
            <div className="pl-route"><strong>{d.origin} → {d.destination}</strong><span>{shortDate(d.date)}</span></div>
            <div className="pl-line"><strong>{d.departure}{d.arrival && ' – '+d.arrival}</strong><span>{d.flight}</span></div>
            <small>{d.seats === undefined ? 'Assentos sem informação' : d.seats === 1 ? '1 assento' : d.seats+' assentos'}
              {d.standby !== undefined ? ' · '+d.standby+' em stand by' : source === 'mine' && ' · Stand by sem informação'}
              {d.gate && ' · Portão '+d.gate}</small>
          </div>}
          <div className="pl-fields" hidden={Boolean(folded[n])}>
          {([['flight','Voo','text','LA0000'],['date','Data de saída','date',''],
            ['origin','Origem','text','IATA'],['destination','Destino','text','IATA'],
            ['departure','Saída','time',''],['arrival','Chegada (opcional)','time',''],
            ['gate','Portão (opcional)','text','']] as const).map(([k,label,type,placeholder]) =>
            <label key={k}>{label}
              <input type={type} value={d[k]} autoComplete="off" autoCapitalize="characters" spellCheck={false}
                placeholder={placeholder} maxLength={k === 'origin' || k === 'destination' ? 3 : k === 'gate' ? 6 : 10}
                onChange={e => edit({...d,[k]: e.target.value.toUpperCase()},n)}/>
            </label>)}
          <label>Assentos (opcional)
            <input type="text" inputMode="numeric" autoComplete="off" maxLength={3} placeholder="—" value={d.seats ?? ''}
              onChange={e => {
                const value = e.target.value;
                if (/^\d{0,3}$/.test(value)) edit({...d,seats:value === '' ? undefined : Number(value), seatsReadAt:undefined},n);
              }}/>
          </label>
          {(source === 'mine' || d.standby !== undefined) && <label className="pl-copy">Pessoas em stand by (opcional)
            <input type="text" inputMode="numeric" autoComplete="off" maxLength={3} placeholder="—" value={d.standby ?? ''}
              onChange={e => {
                const value = e.target.value;
                if (/^\d{0,3}$/.test(value)) edit({...d,standby:value === '' ? undefined : Number(value), standbyReadAt:undefined},n);
              }}/>
          </label>}
          </div>
          {!editing && <div className="pl-copy pl-actions">
            <button type="button" className="pl-choice" aria-pressed={primaryIndex===n}
              onClick={() => setPrimaryIndex(primaryIndex===n ? -1 : n)}>
              {primaryIndex===n ? <><Check size={16}/>Principal no Radar</> : 'Definir como principal'}
            </button>
            {n < folded.length && <button type="button" className="pl-icon-action" aria-expanded={!folded[n]}
              aria-label={(folded[n] ? 'Editar dados do voo ' : 'Recolher dados do voo ')+(n+1)}
              disabled={!folded[n] && !check(d)}
              onClick={() => setFolded(flags => flags.map((flag,i) => i===n ? !flag : flag))}>
              {folded[n] ? <Pencil size={17}/> : <Check size={17}/>}
            </button>}
            {drafts.length > 1 && <button type="button" className="pl-icon-action" aria-label={'Retirar linha '+(n+1)} onClick={() => {
              setDrafts(drafts.filter((_,i) => i!==n));
              setFolded(flags => flags.filter((_,i) => i!==n));
              setPrimaryIndex(index => index===n ? -1 : index>n ? index-1 : index);
            }}><X size={17}/></button>}
          </div>}
          {n === 0 && source === 'search' && check(d) && drafts.slice(1).some(r => !r.date || !r.origin || !r.destination)
            && <button className="pl-copy" type="button" onClick={() => setDrafts(drafts.map(r => ({
              ...r, date:r.date || d.date, origin:r.origin || d.origin, destination:r.destination || d.destination
            })))}>Preencher rota e data nos campos vazios</button>}
        </fieldset>)}
        {!editing && drafts.length < 20 && <button type="button" onClick={() => {
          const {origin,destination,date} = drafts[drafts.length-1];
          setDrafts([...drafts,{...blank(),origin,destination,date}]);
        }}><Plus size={16}/>Outra opção na rota</button>}
        {drafts.some(d => !check(d)) && <small>Confira o voo, as siglas de três letras, a data e a saída de cada trecho.</small>}
        <button type="button" className="pl-primary" disabled={drafts.some(d => !check(d))} onClick={save}>Salvar no Radar</button>
      </>}
      {step !== 'list' && <button type="button" onClick={() => {reset(); goTop();}}>{busy ? 'Cancelar leitura' : 'Cancelar'}</button>}
      </>}
    </div>}
  </section>;
}
