import type {PayrollPage,PayrollGeometryRow,PayrollField,PayrollSource,PayrollItem,PrivatePayrollExtraction} from './privatePayrollExtraction';
import {receiptBalanced} from './positionedPayrollExtraction';
// Vacation receipt: one payment. The monthly split printed below the lines is
// accounting only, so it is checked against the net and never added to it.
const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim().replace(/\s+/g,' ');
const line=(r:PayrollGeometryRow)=>norm(r.cells.map(c=>c.text).join(' '));
const amount=(s:string)=>/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(s)?Number(s.replace(/[.,]/g,''))/100:null;
const day=(s:string)=>{const m=/^(\d{2})[./](\d{2})[./](\d{4})$/.exec(s);if(!m)return null;const iso=`${m[3]}-${m[2]}-${m[1]}`,t=Date.parse(iso+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===iso?iso:null;};
const empty=<T>():PayrollField<T>=>({state:'absent',candidates:[],unresolvedSources:[]});
function put<T>(f:PayrollField<T>,value:T,s:PayrollSource){const old=f.candidates.find(c=>c.value===value);if(old)old.sources.push(s);else f.candidates.push({value,sources:[s],confidence:'review'});f.state=f.candidates.length>1?'conflict':f.candidates[0].value===0?'zero':'candidate';}
export const isVacationReceipt=(text:string)=>/DEMONSTRATIVO DE FERIAS/.test(norm(text));
export function extractVacationReceipt(pages:readonly PayrollPage[]):PrivatePayrollExtraction{
 const result:PrivatePayrollExtraction={version:1,competence:empty(),creditDate:empty(),monthlyBase:empty(),items:[],totals:{gross:empty(),deductions:empty(),net:empty()},layout:'positioned-table',incomplete:true,unresolvedSources:[],reconciliation:'unavailable',itemReconciliation:'unavailable',requiresReview:true,warnings:['Recibo de férias: conferir à parte; não é salário mensal.']};
 const gozo=new Set<string>(),days=new Set<number>();const split:number[]=[];let section:'head'|'lines'|'net'|'split'='head',bounds:[number,number]|null=null,doubt=false;
 for(const page of pages){
  const rows=page.geometry?.version===1?page.geometry.rows:[];if(!rows.length)doubt=true;
  rows.forEach((row,index)=>{
   const text=line(row),source=(field:string):PayrollSource=>({page:page.page,origin:page.origin??'document-logical',line:row.line,field,text:row.cells.map(c=>c.text).join(' ')});
   const fail=(field:string)=>{doubt=true;result.unresolvedSources.push(source(field));};
   const competence=/^(\d{2})\/(\d{4}) FERIAS\b/.exec(text);if(competence&&+competence[1]>=1&&+competence[1]<=12)put(result.competence,`${competence[2]}-${competence[1]}`,source('COMPETENCIA'));
   if(/DATA DO DEPOSITO$/.test(text)){const value=day(rows[index+1]?.cells.at(-1)?.text.trim()||'');if(value)put(result.creditDate,value,source('DATA DO DEPOSITO'));else fail('DATA DO DEPOSITO');}
   const period=/^PERIODO DE GOZO DE (\S+) A (\S+)$/.exec(text);if(period){const from=day(period[1]),through=day(period[2]);if(from&&through&&from<=through)gozo.add(from+'|'+through);else fail('gozo');}
   const count=/^QUANTIDADE DE DIAS DE FERIAS: (\d{1,2}) DIAS$/.exec(text);if(count)days.add(+count[1]);
   if(text==='DEMONSTRATIVO DAS RUBRICAS'){if(result.items.length)fail('layout');section='lines';bounds=null;return;}
   if(text==='DESDOBRAMENTO DAS FERIAS'){section='split';return;}
   if(section==='split'){if(/^LIQUIDO FERIAS:/.test(text)){const values=row.cells.map(c=>amount(c.text.trim())).filter((v):v is number=>v!==null);if(!values.length||split.length)fail('split');else split.push(...values);}return;}
   if(section==='net'){if(text==='LIQUIDO')return;const value=row.cells.length===1?amount(row.cells[0].text.trim()):null;if(value===null)fail('net');else put(result.totals.net,value,source('net'));section='head';return;}
   if(section!=='lines')return;
   if(!bounds){const credit=row.cells.find(c=>norm(c.text)==='VENCIMENTOS'),debit=row.cells.find(c=>norm(c.text)==='DESCONTOS');if(credit&&debit&&credit.x<debit.x)bounds=[credit.x,debit.x];else fail('layout');return;}
   const [creditX,debitX]=bounds,money=row.cells.filter(c=>c.x>=creditX-0.5),values=money.map(c=>amount(c.text.trim()));
   if(values.some(v=>v===null)||money.some(c=>c.width===null||c.x<debitX&&c.x+c.width>debitX+0.5)){fail('item');return;}
   if(/^TOTAL\b/.test(text)){if(money.length!==2||money[0].x>=debitX||money[1].x<debitX)fail('totals');else{put(result.totals.gross,values[0]!,source('gross'));put(result.totals.deductions,values[1]!,source('deductions'));}section='net';return;}
   const label=/^(\/?[A-Z0-9]{3,4}) (.+)$/i.exec(row.cells.filter(c=>c.x<creditX-0.5).map(c=>c.text.trim()).join(' '));
   if(!label||money.length!==1){fail('item');return;}
   const quantity=/^(.*?) (\d+,\d{2})$/.exec(label[2]),direction=money[0].x>=debitX?'debit':'credit',name=quantity?quantity[1]:label[2];
   const item:PayrollItem={code:label[1],label:name,direction,kind:direction==='debit'?'deduction':/13/.test(name)?'thirteenth':'vacation',...(direction==='credit'?{nature:/13/.test(name)?'thirteenth' as const:'vacation' as const}:{}),amount:empty(),recurring:'unconfirmed'};
   if(result.items.some(i=>i.code===item.code)){fail('item');return;}
   put(item.amount,values[0]!,source('amount'));if(quantity){item.quantity=empty();put(item.quantity,amount(quantity[2])!,source('quantity'));}result.items.push(item);
  });
 }
 const net=result.totals.net.candidates[0]?.value;
 if(split.length&&(net===undefined||split.reduce((n,v)=>n+Math.round(v*100),0)!==Math.round(net*100)))doubt=true;
 const [range]=gozo,[total]=days,[from,through]=(range||'|').split('|');
 const spanned=range?(Date.parse(through+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1:0;
 if(gozo.size!==1||days.size!==1||spanned!==total||result.competence.candidates.length!==1||result.creditDate.candidates.length!==1)doubt=true;
 const advance=result.items.find(i=>i.code==='/331'&&i.direction==='credit');
 if(result.competence.candidates.length===1)for(const item of result.items)item.competence=result.competence.candidates[0].value;
 result.special={type:'vacation',balanced:!doubt&&receiptBalanced(result),...(advance?{thirteenthAdvance:advance.amount.candidates[0].value}:{}),...(range&&days.size===1?{vacation:{from,through,days:total}}:{})};
 return result;
}
