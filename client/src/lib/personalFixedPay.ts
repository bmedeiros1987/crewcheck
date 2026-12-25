import {confirmedRateValueAt} from './financialStatementLearning';
import {readFinancialSetting} from './financialSettingStore';
import {readMonthlyFinancialSettings} from './financialMonthlySettings';
import {applyMonthlySalaryInputs} from './monthlySalaryInputs';

export const BASE_PAY_SETTING='crewcheck_salary_base_brl',FIXED_ADDITIONS_SETTING='crewcheck_salary_fixed_additions_brl';
export type PersonalFixedPay={basePay:number;baseConfigured:boolean;fixedAdditions:number;fixedAdditionsConfigured?:boolean;baseLabel?:string;source:string};

/** Same reading as the salary engine: one comma as the decimal mark. */
function savedNumber(key:string):number|null{
 const raw=readFinancialSetting(key).trim().replace(',','.');
 return raw&&Number.isFinite(Number(raw))?Number(raw):null;
}
/** The account's own fixed pay for a month, in the engine's precedence. It needs
 * no roster, so the next payroll month keeps a salary the user already gave. */
export function personalFixedPay(month:string):PersonalFixedPay{
 const manual=savedNumber(BASE_PAY_SETTING),base=manual??confirmedRateValueAt('salary.base',month+'-01'),additions=savedNumber(FIXED_ADDITIONS_SETTING);
 return applyMonthlySalaryInputs({basePay:base??0,baseConfigured:base!==null,fixedAdditions:additions??0,fixedAdditionsConfigured:additions!==null,
  inssDeduction:0,irrfDeduction:0,otherDeductions:0,configured:false,source:manual!==null?'Valor informado por você nesta conta.':'Demonstrativo conferido nesta conta.'},month,readMonthlyFinancialSettings(month));
}
/** "3.500,50", "3500,50", "3500.50" and "R$ 3.500" to reais; anything else is refused. */
export function parseReais(text:string):number|null{
 const raw=text.replace(/R\$|\s/g,'');
 if(!/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(raw))return null;
 const value=Number(/^\d{1,3}(\.\d{3})+/.test(raw)?raw.replace(/\./g,'').replace(',','.'):raw.replace(',','.'));
 return Number.isFinite(value)&&value<=1_000_000?value:null;
}
