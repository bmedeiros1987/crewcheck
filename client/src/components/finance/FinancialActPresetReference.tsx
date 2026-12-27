import {salaryFloorReference} from '@/lib/financialReferenceCatalog';
import {cabinSalaryRateReference} from '@/lib/cabinSalaryRateReference';
import {actFixedRole} from '@/lib/personalFixedPay';
import {percentLabel} from '@/lib/actIndexation';
import type {PayrollProjectionPeriod} from '@/lib/payrollProjectionPeriods';
import {useFinancialPrivacy} from './FinancialPrivacy';

/** Documentary defaults stay separate from observed individual earnings. */
export default function FinancialActPresetReference({period,pilot=false}:{period:PayrollProjectionPeriod;pilot?:boolean}){
 const privacy=useFinancialPrivacy(),money=(minor:number)=>privacy.amount(new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(minor/100));
 const role=actFixedRole(pilot?'pilot':'cabin');
 const during=role&&salaryFloorReference({company:'TAM',role,stage:'probation',month:period.fixedMonth});
 const after=role&&salaryFloorReference({company:'TAM',role,stage:'regular',month:period.fixedMonth});
 const rates=pilot?null:cabinSalaryRateReference(period.operationalVariableMonth);
 return <div data-financial-act-preset={period.basis}>
  <small>LATAM Brasil · {pilot?'pilotos':'comissários'} · {period.basis==='system_default'?'padrão de cálculo; vínculo individual não confirmado':'perfil financeiro declarado'}</small>
  <details><summary aria-label="Entender o padrão financeiro ACT">i · Referência ACT</summary>
   <p>Produção {period.operationalVariableMonth}; tarifa {period.rateMonth}; fixos da folha {period.fixedMonth}; crédito previsto {period.expectedCreditMonth}. A data e o recebimento não estão confirmados.</p>
   {during&&after?<p>Pisos de referência dos fixos, incluindo CO: experiência até 90 dias {money(during.amountMinor)}; após experiência {money(after.amountMinor)}. O cálculo usa o valor após a experiência quando não há valor seu ou de holerite conferido.</p>:<p>Piso dos fixos de {period.fixedMonth} pendente de referência econômica vigente. Nenhum valor anterior foi prorrogado.</p>}
   {rates?<p>{rates.estimated?'Estimativa, ainda não conferida com a folha da LATAM. ':''}Tarifas de referência: KM base {privacy.amount(String(rates.dayKm))} R$/km; KM majorado {privacy.amount(String(rates.nightKm))} R$/km; reserva {privacy.amount(String(rates.reserveHour))} R$/h; sobreaviso {privacy.amount(String(rates.standbyHour))} R$/h. Reajuste de {percentLabel(rates.adjustmentBasisPoints)} já aplicado; não é tarifa individual homologada.</p>:!pilot&&<p>Tarifa de {period.rateMonth} ainda sem versão econômica comprovada. Os valores conhecidos das demais rubricas são preservados; não inventamos o próximo reajuste.</p>}
   <p>O padrão não confirma inventário integral, descontos, KM remunerável por trecho ou classificação corporativa noturna. Holerite revisado e valores pessoais têm precedência, inclusive zero, somente nas competências de origem.</p>
   <a href={pilot?'/legal/ACT-Pilotos-2025-2027.pdf':'/legal/ACT-Comissarios-2025-2027.pdf'} target="_blank" rel="noopener noreferrer">ACT 2025–2027 · fonte documental</a>
  </details>
 </div>;
}
