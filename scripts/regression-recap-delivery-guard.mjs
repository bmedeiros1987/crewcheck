import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const values = new Map();
globalThis.localStorage = { getItem: k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k) };
globalThis.sessionStorage = { removeItem:()=>{} };
globalThis.window = new EventTarget();
window.location={origin:'https://synthetic.invalid'};
window.atob=globalThis.atob; window.btoa=globalThis.btoa;
const account=(id='SYNTHETIC-A',crewId='99999999')=>({id,crewId,role:'user',email:'same@example.invalid',emailVerified:true});
function switchAccount(user,token='synthetic-a') { window.dispatchEvent(new Event('crewcheck:auth-will-change')); localStorage.setItem('crewcheck_auth_token',token); localStorage.setItem('crewcheck_auth_user',JSON.stringify(user)); window.dispatchEvent(new Event('crewcheck:auth-changed')); }
const crewToken=({crewId})=>crewId? 'ID:'+crewId:'';
const recap={period:'2032', title:'2032', until:'2032-12-31',complete:true, totals:{flights:2,hours:4,km:1000,cities:2,stays:0,daysOff:0,extras:0}, coverage:{monthsWithRecords:12,monthsExpected:12,distanceSectors:2},rankings:[],records:[]};
const response=user=>new Response(JSON.stringify({ok:true,authenticated:true,user,stayAlarmLease:{serverNow:0,sessionExpiresAt:300000}}),{headers:{'content-type':'application/json'}});
let nextGetMe=null, requests=[];
globalThis.fetch=(url,init)=>{ requests.push({url, method:init?.method||'GET'}); assert.equal(url,'/api/auth/me','no remote delivery endpoint'); return nextGetMe ? nextGetMe() : Promise.resolve(response(JSON.parse(localStorage.getItem('crewcheck_auth_user')))); };
const modules = loadClientModules({files:['client/src/lib/recapDeliveryGuard.ts','client/src/lib/authClient.ts','client/src/lib/yearRecapDelivery.ts','client/src/lib/androidAppDownload.ts'],stubs:{pdfParser:'',brand:'module.exports={crewCheckLogoDataUrl(){return globalThis.syntheticRecapLogo()}}',blobDownload:'module.exports={requestBlobDownload(){throw Error("unexpected export")}}'},prefix:'synthetic-recap-delivery-'});
try {
 fs.symlinkSync(path.resolve('node_modules'),path.join(modules.dir,'node_modules'),'dir');
 const guard=modules.load('recapDeliveryGuard'), delivery=modules.load('yearRecapDelivery'), android=modules.load('androidAppDownload');
 const open=()=>guard.captureRecapSource('ID:99999999',crewToken);
 const admit=async()=>guard.admitRecapDelivery(open(),recap,()=>true);
 switchAccount(account()); let ticket=await admit(); assert.ok(ticket.isCurrent());
 await assert.rejects(delivery.sendYearRecapByEmail(recap,ticket),/temporariamente indisponível/);
 await assert.rejects(delivery.sendYearRecapToTelegram(recap,ticket),/temporariamente indisponível/);
 assert.equal(requests.length,1,'both remote paths stop before status, PDF/arrayBuffer or POST');
 await assert.rejects(delivery.sendYearRecapByEmail({...recap},ticket),/confirmar/);
 // A delayed canonical identity GET cannot release an old recap into the new generation.
 let release; nextGetMe=()=>new Promise(resolve=>{release=resolve});
 const staleAdmission=admit();
 switchAccount(account('SYNTHETIC-B'),'synthetic-b'); release(response(account())); nextGetMe=null;
 await assert.rejects(staleAdmission); assert.ok(!ticket.isCurrent());
 // Exact same ID/crew/token but a new generation invalidates a captured operation.
 switchAccount(account()); ticket=await admit();
 globalThis.syntheticRecapLogo=()=>new Promise(resolve=>{release=resolve});
 const pendingPdf=delivery.downloadYearRecap(recap,{minutes:45,measured:1,candidates:1},ticket);
 switchAccount(account()); release('');
 await assert.rejects(pendingPdf,/confirmar/);
 await assert.rejects(delivery.sendYearRecapToTelegram(recap,ticket),/confirmar/);
 // The private PDF is bound to exactly the admitted recap object and delayed
 // preparation is subject to the very same generation lease.
 const privateRecap={...recap,operations:{period:recap.period,coveredDates:1}};
 ticket=await guard.admitRecapDelivery(open(),privateRecap,()=>true);
 await assert.rejects(delivery.downloadPrivateYearRecap({...privateRecap},{minutes:null,measured:0,candidates:0},ticket),/confirmar/);
 globalThis.syntheticRecapLogo=()=>new Promise(resolve=>{release=resolve});
 const pendingPrivate=delivery.downloadPrivateYearRecap(privateRecap,{minutes:null,measured:0,candidates:0},ticket);
 switchAccount(account());release('');
 await assert.rejects(pendingPrivate,/confirmar/);
 const wrongPeriod={...privateRecap,operations:{...privateRecap.operations,period:'2031'}};
 ticket=await guard.admitRecapDelivery(open(),wrongPeriod,()=>true);
 await assert.rejects(delivery.downloadPrivateYearRecap(wrongPeriod,{minutes:null,measured:0,candidates:0},ticket),/indisponíveis/);
 // Native download independently fences its real async arrayBuffer step.
 ticket=await admit(); let saves=0;
 const pendingArrayBuffer=android.deliverOnAndroidApp({saveDownload(){saves++;return '{"ok":true,"uri":"fake"}'}},{arrayBuffer:()=>new Promise(resolve=>{release=resolve}),type:'application/pdf'},'synthetic.pdf',{localOnly:true,isCurrent:ticket.isCurrent});
 switchAccount(account('SYNTHETIC-B'),'synthetic-b'); release(new ArrayBuffer(8));
 assert.deepEqual(await pendingArrayBuffer,{via:'cancelled'}); assert.equal(saves,0);
 // Identical email and crew do not replace a different stable server ID.
 switchAccount(account()); nextGetMe=()=>Promise.resolve(response(account('SYNTHETIC-B')));
 await assert.rejects(admit(),/confirmar/); nextGetMe=null;
 switchAccount({...account(),id:null}); assert.equal(open(),null);
 switchAccount({...account(),role:'visitor'}); assert.equal(open(),null);
 console.log('PASS recap delivery: authoritative stable ID+crew, delayed GET, delayed PDF, Android arrayBuffer, same identity new-generation replay denied, remote delivery fails closed');
} finally { modules.cleanup(); }
