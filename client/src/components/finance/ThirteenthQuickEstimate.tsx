import {useState} from 'react';
import {estimateThirteenth,thirteenthMonthlyBase} from '@/lib/salaryQuickEstimate';
import type {PayrollSnapshot} from '@/lib/payrollPaymentComposition';
import {useFinancialPrivacy} from './FinancialPrivacy';
import {minorBRL} from './SalaryEstimate';

/** 13º em dois campos: o salário vem da escala e da CCT, os meses começam em 12. */
export default function ThirteenthQuickEstimate({snapshots,year}:{snapshots:readonly PayrollSnapshot[];year:number}){
 const privacy=useFinancialPrivacy(),base=thirteenthMonthlyBase(snapshots,year);
 const [typed,setTyped]=useState<number|null>(null),[months,setMonths]=useState(12);
 const monthly=typed??base?.monthlyMinor??0,result=estimateThirteenth(monthly,months,year);
 const money=(minor:number)=>privacy.amount(minorBRL(minor));
 return <section className="cc-thirteenth-quick" data-thirteenth-quick aria-label={`13º de ${year}`}>
  {result&&<><strong aria-live="polite">{money(result.netMinor)}</strong><span>líquido estimado de {year}</span>
   <dl className="cc-thirteenth-parts"><div><dt>1ª parcela · até 30/11</dt><dd>{money(result.firstMinor)}</dd></div><div><dt>2ª parcela · até 20/12</dt><dd>{money(result.secondMinor)}</dd></div><div><dt>Bruto</dt><dd>{money(result.grossMinor)}</dd></div><div><dt>INSS e IRRF</dt><dd>− {money(result.inssMinor+result.irrfMinor)}</dd></div></dl></>}
  {!privacy.hidden&&<div className="cc-thirteenth-inputs">
   {/* Teclado numérico: os dois últimos dígitos são os centavos. */}
   <label>Salário médio do mês<input type="text" inputMode="numeric" autoComplete="off" value={monthly?minorBRL(monthly):''} placeholder="R$ 0,00" onChange={event=>{const digits=event.target.value.replace(/\D/g,'').slice(0,9);setTyped(digits?Number(digits):0);}}/></label>
   <label>Meses trabalhados<select value={months} onChange={event=>setMonths(Number(event.target.value))}>{Array.from({length:12},(_,index)=>12-index).map(value=><option key={value} value={value}>{value}</option>)}</select></label>
  </div>}
  {typed!==null&&base?<button type="button" onClick={()=>setTyped(null)}>Usar o valor da escala</button>
   :base&&<small>{base.baseSource==='act_floor'?'Salário-base da ACT':'Seu salário-base'} + média de {base.months} {base.months===1?'escala':'escalas'}, com DSR.</small>}
 </section>;
}
