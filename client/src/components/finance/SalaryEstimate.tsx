import type {ReactNode} from 'react';
import {ChevronDown} from 'lucide-react';
import {estimateWithholding,type SalaryEstimate as Estimate} from '@/lib/salaryQuickEstimate';
import type {MonthlyFinancialSettings} from '@/lib/financialMonthlySettings';
import type {SalaryDisplayBasis} from '@/lib/salaryDisplayBasis';
import {useFinancialPrivacy} from './FinancialPrivacy';
import './salary-estimate.css';

export const minorBRL=(minor:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(minor/100);

export function SalaryEstimate({estimate,basis,paymentMonth,record,children}:{estimate:Estimate;basis:SalaryDisplayBasis;paymentMonth?:string;record:MonthlyFinancialSettings|null;children?:ReactNode}){
 const privacy=useFinancialPrivacy(),money=(minor:number)=>privacy.amount(minorBRL(minor));
 const informed=(key:string)=>{const item=record?.values[key];return item?.kind==='deduction'&&item.currency==='BRL'&&item.amountMinor!==null&&Number.isSafeInteger(item.amountMinor)&&item.amountMinor>=0?item.amountMinor:null;};
 const tax=basis==='net'?estimateWithholding(estimate.grossMinor,estimate.fixedMonth,paymentMonth):null;
 const deductions=tax?[
  {label:'INSS',amountMinor:informed('inss')??tax.inssMinor},{label:'IRRF',amountMinor:informed('irrf')??tax.irrfMinor},
  {label:'Outros descontos',amountMinor:informed('other_deductions')??0},
 ].filter(item=>item.amountMinor>0):[];
 const net=tax?estimate.grossMinor-deductions.reduce((sum,item)=>sum+item.amountMinor,0):null;
 if(basis==='net'&&net===null)return <>{children}</>;
 return <section className="cc-salary-estimate" data-salary-estimate={basis} aria-label="Salário estimado">
  <strong aria-live="polite">{money(basis==='net'?Math.max(0,net!):estimate.grossMinor)}</strong>
  <p>{basis==='net'?'líquido estimado':'bruto estimado'} · com DSR</p>
  <details><summary>Composição<ChevronDown size={18} aria-hidden="true"/></summary>
   <dl>{estimate.lines.map(line=><div key={line.key}><dt>{line.label}</dt><dd>{money(line.amountMinor)}</dd></div>)}
    {deductions.map(line=><div key={line.label} data-deduction><dt>{line.label}</dt><dd>− {money(line.amountMinor)}</dd></div>)}</dl>
   {estimate.notes.map(note=><small key={note}>{note}</small>)}
   {tax?.previousTable&&<small>INSS e IRRF pela tabela de 2026.</small>}
   {children&&<div className="cc-salary-estimate-checked"><small>Só o que já foi conferido:</small>{children}</div>}
  </details>
 </section>;
}
