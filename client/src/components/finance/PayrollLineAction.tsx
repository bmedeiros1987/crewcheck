import {useId,useState,type FormEvent} from 'react';
import {Star} from 'lucide-react';
import {CHIEF_MONTHS_SETTING,parseChiefMonths,withChiefMonth} from '@/lib/chiefGratification';
import {isCabinChief} from '@/lib/cabinFunction';
import {readFinancialSetting,writeFinancialSetting} from '@/lib/financialSettingStore';
import {BASE_PAY_SETTING,FIXED_ADDITIONS_SETTING,parseReais} from '@/lib/personalFixedPay';
import type {PaymentLineAction} from '@/lib/nextFinancialPayment';

const FIELDS={
 base:{key:BASE_PAY_SETTING,label:'Seu salário-base (R$)',minimum:0.01},
 additions:{key:FIXED_ADDITIONS_SETTING,label:'Seus adicionais fixos (R$); 0 se não recebe',minimum:0},
} as const;

function AmountForm({kind}:{kind:keyof typeof FIELDS}){
 const field=FIELDS[kind],id=useId(),[value,setValue]=useState(()=>readFinancialSetting(field.key).replace('.',',')),[error,setError]=useState(''),saved=readFinancialSetting(field.key)!=='';
 const save=(event:FormEvent)=>{
  event.preventDefault();
  // Clearing a saved amount gives the calculation back to the ACT or the payslip.
  const amount=value.trim()===''&&saved?'':parseReais(value);
  if(amount===null||amount!==''&&amount<field.minimum){setError('Digite só o valor, como 3.500,00.');return;}
  setError(writeFinancialSetting(field.key,String(amount))?'':'Não foi possível salvar nesta conta.');
 };
 return <form className="cc-payroll-line-action" onSubmit={save}>
  <label htmlFor={id}>{field.label}</label>
  <div><input id={id} inputMode="decimal" autoComplete="off" value={value} aria-invalid={Boolean(error)} aria-describedby={id+'-hint'} onChange={event=>setValue(event.target.value)}/><button type="submit">Salvar</button></div>
  <small id={id+'-hint'} role={error?'alert':undefined}>{error||'Fica salvo só nesta conta, neste aparelho, e vale para todos os meses.'}{!error&&saved&&kind==='base'&&' Deixe em branco para voltar ao valor da ACT ou do holerite.'}</small>
 </form>;
}

function ChiefMonth({month,markable,openFlights}:{month:string;markable:boolean;openFlights:()=>void}){
 const [failed,setFailed]=useState(false),raw=readFinancialSetting(CHIEF_MONTHS_SETTING),chosen=parseChiefMonths(raw).includes(month);
 return <div className="cc-payroll-line-action cc-chief-bar">
  {markable&&!isCabinChief()&&<button type="button" className="cc-chief-toggle" aria-pressed={chosen} onClick={()=>setFailed(!writeFinancialSetting(CHIEF_MONTHS_SETTING,withChiefMonth(raw,month,!chosen)))}><Star size={16} aria-hidden="true"/> Sou chefe em {month.slice(5)}/{month.slice(0,4)}</button>}
  <button type="button" className="cc-chief-toggle" onClick={openFlights}>Escolher voo a voo</button>
  {failed&&<small role="alert">Não foi possível salvar nesta conta.</small>}
 </div>;
}

/** A known amount is editable here only when it was typed by the user. */
export const canChangeAnswer=(action:PaymentLineAction)=>action.kind==='chief'||action.kind==='instruction'||action.suggested===true||readFinancialSetting(FIELDS[action.kind].key)!=='';

/** What only the crew member can answer, asked on the line that needs it. */
export default function PayrollLineAction({action,known,hidden,openFlights}:{action:PaymentLineAction;known:boolean;hidden:boolean;openFlights:()=>void}){
 const amount=(kind:keyof typeof FIELDS)=>hidden?<p className="cc-payroll-line-action">Mostre os valores para informar este campo.</p>:<AmountForm kind={kind}/>;
 if(action.kind==='chief')return <><ChiefMonth month={action.month} markable={action.markable} openFlights={openFlights}/>{action.askBase&&amount('base')}</>;
 if(action.kind==='instruction')return <><div className="cc-payroll-line-action cc-chief-bar"><button type="button" className="cc-chief-toggle" onClick={openFlights}>Marcar voos</button></div>{action.askBase&&amount('base')}</>;
 return known&&!canChangeAnswer(action)?null:amount(action.kind);
}
