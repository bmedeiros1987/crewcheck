// Real jsPDF output from the private download action, using only generated
// records and a local synthetic identity; no browser, network or actual file delivery.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { loadClientModules } from './lib/ts-module-harness.mjs';
const values=new Map();
globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
globalThis.sessionStorage={removeItem(){}};
globalThis.window=new EventTarget();window.location={origin:'https://synthetic.invalid'};window.atob=globalThis.atob;window.btoa=globalThis.btoa;
const user={id:'SYNTHETIC-A',crewId:'99999999',role:'user',email:'owner@example.invalid'};
localStorage.setItem('crewcheck_auth_user',JSON.stringify(user));localStorage.setItem('crewcheck_auth_token','synthetic-a');
const requests=[], downloads=[];
globalThis.fetch=(url,init)=>{requests.push({url,method:init?.method||'GET'});assert.equal(url,'/api/auth/me');return Promise.resolve(new Response(JSON.stringify({ok:true,authenticated:true,user,stayAlarmLease:{serverNow:0,sessionExpiresAt:300000}}),{headers:{'content-type':'application/json'}}));};
globalThis.syntheticDownload=(blob,name,options)=>{assert.equal(options.localOnly,true);assert.equal(options.isCurrent(),true);downloads.push({blob,name});};
const modules=loadClientModules({files:['client/src/lib/yearRecapDelivery.ts','client/src/lib/yearRecap.ts'],stubs:{pdfParser:'',brand:'module.exports={CREWCHECK_BRAND:{name:"CrewCheck"},crewCheckLogoDataUrl:async()=>"",addCrewCheckPdfLogo(){}}',blobDownload:'module.exports={requestBlobDownload:(...args)=>globalThis.syntheticDownload(...args)}'},prefix:'synthetic-recap-operations-pdf-'});
try {
  fs.symlinkSync(path.resolve('node_modules'),path.join(modules.dir,'node_modules'),'dir');
  const {buildYearRecap}=modules.load('yearRecap'), guard=modules.load('recapDeliveryGuard'),delivery=modules.load('yearRecapDelivery');
  const options={period:'2032-01',now:'2032-02-02T12:00',includeOperations:true};
  const row=(date,type,pairingCode=type,extra={})=>({date,type,pairingCode,base:'BSB',dayOfWeek:'',dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',clockBasis:'brasilia',isNextDay:false,legs:[],dutyHours:4,flyingHours:0,hotel:null,...extra});
  const rows=[row('02/01/2032','CRM','CAF'),row('02/01/2032','OTHER','CAF',{dutyReport:null,dutyDebrief:null,publishedWithoutClock:true}),row('03/01/2032','ASB'),row('04/01/2032','HSB'),row('05/01/2032','OTHER','SICK')];
  const flight=row('06/01/2032','VOO','SYN',{legs:[{flightNumber:'LA1234',origin:'BSB',destination:'GRU',departureTime:'08:00',arrivalTime:'10:00',workType:'OP',duration:2}]});
  const mixed=buildYearRecap([...rows,flight],options),noFlight=buildYearRecap(rows,options);
  const crewToken=({crewId})=>crewId?'ID:'+crewId:'';
  const admit=recap=>guard.admitRecapDelivery(guard.captureRecapSource('ID:99999999',crewToken),recap,()=>true);
  const ground={minutes:null,measured:0,candidates:0};
  async function text(blob){
    const task=getDocument({data:new Uint8Array(await blob.arrayBuffer()),useSystemFonts:true});
    try {
      const doc=await task.promise,pages=[];
      assert.ok(doc.numPages>0);
      for(let p=1;p<=doc.numPages;p++){const page=await doc.getPage(p);pages.push((await page.getTextContent()).items.map(item=>item.str||'').join(' '));}
      return pages.join(' ').replace(/\s+/g,' ').normalize('NFC');
    }finally{await task.destroy();}
  }
  await delivery.downloadYearRecap(mixed,ground,await admit(mixed));
  assert.equal(downloads[0].name,'CrewCheck_Retrospectiva_2032-01.pdf');
  const common=await text(downloads[0].blob);
  assert.doesNotMatch(common,/OPERACIONAL PRIVADO|CAFs \(combate à fadiga\)|Horas ociosas confirmadas|Dispensa médica/);
  for(const [recap,dates] of [[mixed,5],[noFlight,4]]){
    await delivery.downloadPrivateYearRecap(recap,ground,await admit(recap));
    const file=downloads.at(-1);assert.equal(file.name,'CrewCheck_Retrospectiva_2032-01_Operacional_privado.pdf');
    const pdf=await text(file.blob);
    assert.match(pdf,/OPERACIONAL PRIVADO/);
    assert.match(pdf,/CAFs \(combate à fadiga\).*Pelo menos 1/);
    assert.match(pdf,/Horas sem vínculo \(estimativa\).*4h00/);
    assert.match(pdf,/Horas ociosas confirmadas.*Indisponível/);
    assert.ok(pdf.includes(dates+'/31'),pdf);
    assert.match(pdf,/Dispensa médica/);
    assert.ok(!pdf.includes(user.email)&&!pdf.includes(user.crewId));
  }
  await assert.rejects(delivery.downloadYearRecap(noFlight,ground,await admit(noFlight)),/sem período ou voos/);
  // Private-only February CAF cannot alter a public annual PDF whose only
  // legacy publication month is January. The separately private export covers it.
  const crossMonth=[{...flight,date:'10/01/2032'},row('01/02/2032','OTHER','CAF')];
  const annual={period:'2032',now:'2032-02-02T12:00'};
  const publicYear=buildYearRecap(crossMonth,annual);
  const privateYear=buildYearRecap(crossMonth,{...annual,includeOperations:true});
  await delivery.downloadYearRecap(publicYear,ground,await admit(publicYear));
  const plainYear=await text(downloads.at(-1).blob);
  await delivery.downloadYearRecap(privateYear,ground,await admit(privateYear));
  assert.equal(await text(downloads.at(-1).blob),plainYear,'ordinary PDF text invariant under private-only coverage');
  assert.match(plainYear,/1\/2 meses com registros/);
  await delivery.downloadPrivateYearRecap(privateYear,ground,await admit(privateYear));
  const privateYearPdf=await text(downloads.at(-1).blob);
  assert.match(privateYearPdf,/Cobertura do resumo comum.*1\/2 meses com registros/);
  assert.match(privateYearPdf,/Datas com publicação.*2\/33/);
  assert.match(privateYearPdf,/CAFs \(combate à fadiga\).*1/);
  const feb=buildYearRecap(crossMonth,{period:'2032-02',now:annual.now,includeOperations:true});
  await delivery.downloadPrivateYearRecap(feb,ground,await admit(feb));
  assert.equal(downloads.at(-1).name,'CrewCheck_Retrospectiva_2032-02_Operacional_privado.pdf');
  const febText=await text(downloads.at(-1).blob);
  assert.match(febText,/Datas com publicação.*1\/2/);
  assert.match(febText,/CAFs \(combate à fadiga\).*1/);
  assert.equal(downloads.length,7);
  if(process.env.RECAP_SYNTHETIC_PDF_DIR){
    const dir=path.resolve(process.env.RECAP_SYNTHETIC_PDF_DIR);fs.mkdirSync(dir,{recursive:true});
    for(const [index,file] of downloads.entries())fs.writeFileSync(path.join(dir,`SYNTHETIC-${index}-${file.name}`),Buffer.from(await file.blob.arrayBuffer()));
  }assert.ok(requests.every(r=>r.url==='/api/auth/me'&&r.method==='GET'));
  console.log('PASS private operational PDF from real jsPDF: both mixed and no-flight periods, matching coverage/CAF/availability, common export does not contain private metrics, download-only approved ticket.');
}finally{modules.cleanup();}
