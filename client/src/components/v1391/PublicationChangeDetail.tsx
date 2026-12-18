import { useEffect, useRef, useState } from 'react';
import { consultPublicationChange } from '@/lib/rosterPublicationRuntime';
import type { Change } from '@/lib/rosterPublicationReview';
const labels: Record<string,string> = {kind:'Atividade',date:'Data publicada',code:'Código',origin:'Origem',destination:'Destino',presentation:'Apresentação',departure:'Partida',arrival:'Chegada',start:'Início da atividade',end:'Fim da atividade',nextDay:'Virada de dia',workType:'Tipo de trabalho',dayType:'Tipo do dia',pairing:'Pairing',hotel:'Hotel publicado'};
const brasilia = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// The review stores instants in UTC. Bare published clocks stay as printed.
export function publicationValue(value: string, key: string) {
  if ((key === 'start' || key === 'end') && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value)) {
    const instant = Date.parse(value);
    if (Number.isFinite(instant)) return `${brasilia.format(instant)} (Brasília)`;
  }
  if (key === 'nextDay' && (value === 'true' || value === 'false')) return value === 'true' ? 'Sim' : 'Não';
  return value;
}

export function PublicationChangeDetail({ change, owner, formatValue=(value:string)=>value }: {change:Change;owner:string;formatValue?:(value:string,key:string)=>string}) {
  const [status,setStatus] = useState('');
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (change.seen) return;
    let active = true, visible = false, pending = false;
    const consult = async () => {
      if (!active || !visible || pending || document.visibilityState !== 'visible') return;
      pending = true;
      const saved = await consultPublicationChange(owner, change.id, change.version);
      if (active) setStatus(saved ? 'Leitura salva.' : 'Não foi possível salvar a leitura. A alteração continua pendente.');
    };
    const observer = new IntersectionObserver(entries => { visible = entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.5); if (visible) requestAnimationFrame(() => { void consult(); }); }, { threshold: 0.5 });
    if (ref.current) observer.observe(ref.current);
    document.addEventListener('visibilitychange', consult);
    return () => { active = false; observer.disconnect(); document.removeEventListener('visibilitychange', consult); };
  }, [owner, change.id, change.version, change.seen]);
  const fields = Object.keys(labels).filter(key=>change.before?.[key] !== change.after?.[key] && (change.before?.[key] || change.after?.[key]));
  return <section ref={ref} className="cc-publication-change" aria-label={`Alteração ${change.id}, versão local ${change.version}`}>
    <h3>{change.kind === 'removed' ? 'Programação removida' : change.kind === 'added' ? 'Programação incluída' : 'O que mudou'} · versão local {change.version}</h3>
    <dl>{fields.map(key=><div key={key}><dt>{labels[key]}</dt><dd>
      <span>Antes: {formatValue(publicationValue(change.before?.[key] || 'Não informado', key), key)}</span>
      <span>Agora: <u>{formatValue(publicationValue(change.after?.[key] || 'Não informado', key), key)}</u></span>
    </dd></div>)}</dl>
    <p>Leitura pessoal desta alteração. Não representa aceite da companhia.</p>
    <span role="status">{change.seen ? <strong>Alteração vista</strong> : status || 'A leitura será registrada ao consultar este detalhe.'}</span>
  </section>;
}
