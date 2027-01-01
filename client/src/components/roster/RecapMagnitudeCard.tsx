import { Clock3, Flag, Globe2, Moon, Plane } from 'lucide-react';
import { recapDistanceMilestones, recapFlightTime } from '@/lib/recapMilestones';

const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const percentLabel = (value: number) => `${percent.format(value)}%`;
const equivalent = (value: number) => value > 0 && value < .01 ? '< 0,01' : decimal.format(Math.floor(value * 100) / 100);

/** A private, lightweight presentation of existing recap totals; no data collection or export. */
export function RecapMagnitudeCard({ km, hours, active }: { km: number; hours: number; active: boolean }) {
  const distance = recapDistanceMilestones(km);
  const time = recapFlightTime(hours);
  const lunar = distance && (distance.moonTrips < 1 ? percentLabel(distance.moonPercent) : `${equivalent(distance.moonTrips)}×`);
  const elapsed = time && [time.days > 0 ? `${integer.format(time.days)} ${time.days === 1 ? 'dia' : 'dias'}` : '', time.hours > 0 ? `${time.hours}h` : '', time.minutes > 0 || (time.days === 0 && time.hours === 0) ? `${time.minutes}min` : ''].filter(Boolean).join(' ');
  return <div className="cc-recap-magnitude" data-active={active}>
    <h2>Até onde cheguei</h2>
    {distance ? <>
      <div className="cc-recap-orbit-hero">
        <div className="cc-recap-orbit" aria-hidden="true"><Globe2/><span className="cc-recap-orbit-path"><Plane/></span></div>
        <div><span>Distância calculada</span><strong>{integer.format(km)} <small>km</small></strong></div>
      </div>
      <div className="cc-recap-equivalents">
        <div><Globe2 aria-hidden="true"/><strong>{equivalent(distance.earthTurns)}</strong><span>voltas na Terra</span></div>
        <div><Moon aria-hidden="true"/><strong>{lunar}</strong><span>da distância média Terra–Lua</span></div>
      </div>
      <section className="cc-recap-stage" aria-label="Marcos da distância">
        {distance.last && <p className="cc-recap-achieved"><Flag aria-hidden="true"/> Conquistado · {distance.last.label}</p>}
        {distance.next ? <>
          <div className="cc-recap-stage-label"><span>Próximo marco</span><strong>{percentLabel(distance.nextProgressPercent!)} da meta</strong></div>
          <p className="cc-recap-next-mark">{distance.next.label}</p>
          <div className="cc-recap-stage-track" role="progressbar" aria-label="Progresso acumulado até o próximo marco" aria-valuemin={0} aria-valuemax={100} aria-valuenow={distance.nextProgressPercent!} aria-valuetext={`${percentLabel(distance.nextProgressPercent!)} da meta: ${distance.next.label}`}>
            <div className="cc-recap-stage-fill" style={{ width: `${distance.nextProgressPercent!}%` }}/>
          </div>
          <p className="cc-recap-stage-rest">Faltam {integer.format(distance.remainingKm!)} km</p>
        </> : <p className="cc-recap-next-mark">Todos os marcos desta lista conquistados!</p>}
      </section>
    </> : <p className="cc-recap-note">Distância calculada indisponível para este período.</p>}
    {time && <div className="cc-recap-flight-equivalent"><Clock3 aria-hidden="true"/><span><strong>{elapsed}</strong> de tempo de voo equivalente · estimativa pela escala</span></div>}
    <p className="cc-recap-magnitude-note">Equivalências ilustrativas em linha reta, só dos voos com distância calculada.{(distance?.next?.id === 'mars-min' || distance?.last?.id === 'mars-min') && ' Distância Terra–Marte variável; referência mínima aproximada.'}</p>
  </div>;
}
