import {confirmedRateValueAt} from './financialStatementLearning';
import {readFinancialSetting} from './financialSettingStore';
import {readMonthlyFinancialSettings} from './financialMonthlySettings';
import {applyMonthlySalaryInputs} from './monthlySalaryInputs';
import {readStoredProfileFunction,resolveCrewFunction} from './actRules';
import {savedCrewFleet} from './crewProfile';
import {captainEquipmentPayMinor,salaryFloorReference,type FinancialCrewRole} from './financialReferenceCatalog';

export const BASE_PAY_SETTING='crewcheck_salary_base_brl',FIXED_ADDITIONS_SETTING='crewcheck_salary_fixed_additions_brl';
export type PersonalFixedPay={basePay:number;baseConfigured:boolean;fixedAdditions:number;fixedAdditionsConfigured?:boolean;additionsLabel?:string;baseLabel?:string;baseFromAct?:boolean;source:string};

/** ACT 2.3.2 has one salary per function. An unknown function or another
 * company has none: nothing is presumed from the roster's default category. */
export function actSalaryRole(roster:{airline?:string;rank?:string},pilotFunction=''):FinancialCrewRole|null{
 if(!['LA','TAM','LATAM'].includes(String(roster.airline||'').trim().toUpperCase()))return null;
 if(/^Comandante/.test(pilotFunction))return 'captain';
 if(/^Copiloto/.test(pilotFunction))return 'copilot';
 const crew=resolveCrewFunction(roster.rank);
 return !pilotFunction&&crew.role==='cabin'&&crew.confidence==='alta'?'cabin':null;
}
/** Base plus compensação orgânica after the 90-day probation, which the app
 * cannot see: the screen says so and the user's own amount always wins. */
export function actBasePay(role:FinancialCrewRole|null|undefined,month:string):number|null{
 const reference=role&&salaryFloorReference({company:'TAM',role,stage:'regular',month});
 return reference?reference.amountMinor/100:null;
}

/** Cabin or pilot scope to the ACT salary row; captain and first officer come from the profile. */
export function actFixedRole(scope?:'cabin'|'pilot'|null):FinancialCrewRole|null{
 if(scope!=='pilot')return scope||null;
 const key=resolveCrewFunction(readStoredProfileFunction()).functionKey;
 return key==='pilot_commander'?'captain':key==='pilot_first_officer'?'copilot':null;
}
export const EQUIPMENT_PAY_LABEL='Gratificação de equipamento (ACT)';
/** Only for a captain who said the aircraft: nothing is presumed from the roster. */
export function actEquipmentPay(role:FinancialCrewRole|null|undefined,month:string):number|null{
 const fleet=savedCrewFleet()||(/embraer/i.test(readStoredProfileFunction())?'embraer':null);
 const minor=role==='captain'&&fleet?captainEquipmentPayMinor(fleet,month):null;
 return minor===null?null:minor/100;
}

/** Same reading as the salary engine: one comma as the decimal mark. */
function savedNumber(key:string):number|null{
 const raw=readFinancialSetting(key).trim().replace(',','.');
 return raw&&Number.isFinite(Number(raw))?Number(raw):null;
}
/** The account's own fixed pay for a month, in the engine's precedence. It needs
 * no roster, so the next payroll month keeps a salary the user already gave. */
export function personalFixedPay(month:string,role?:FinancialCrewRole|null):PersonalFixedPay{
 const manual=savedNumber(BASE_PAY_SETTING),own=manual??confirmedRateValueAt('salary.base',month+'-01'),base=own??actBasePay(role,month),ownAdditions=savedNumber(FIXED_ADDITIONS_SETTING),additions=ownAdditions??actEquipmentPay(role,month);
 return applyMonthlySalaryInputs({basePay:base??0,baseConfigured:base!==null,baseFromAct:own===null&&base!==null,fixedAdditions:additions??0,fixedAdditionsConfigured:additions!==null,...(ownAdditions===null&&additions!==null&&{additionsLabel:EQUIPMENT_PAY_LABEL}),
  inssDeduction:0,irrfDeduction:0,otherDeductions:0,configured:false,source:manual!==null?'Valor informado por você nesta conta.':own===null?'ACT LATAM 2025-2027, cláusula 2.3.2.':'Demonstrativo conferido nesta conta.'},month,readMonthlyFinancialSettings(month));
}
/** "3.500,50", "3500,50", "3500.50" and "R$ 3.500" to reais; anything else is refused. */
export function parseReais(text:string):number|null{
 const raw=text.replace(/R\$|\s/g,'');
 if(!/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(raw))return null;
 const value=Number(/^\d{1,3}(\.\d{3})+/.test(raw)?raw.replace(/\./g,'').replace(',','.'):raw.replace(',','.'));
 return Number.isFinite(value)&&value<=1_000_000?value:null;
}
