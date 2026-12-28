import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {build} from 'esbuild';
// Synthetic observations only; no provider, key or network.
const dir=fs.mkdtempSync(path.join(process.cwd(),'.admin-radar-'));
try{
 const out=path.join(dir,'lib.cjs');await build({entryPoints:['client/src/lib/radarAdminDiagnostics.ts'],bundle:true,platform:'node',format:'cjs',outfile:out});
 const {radarProviderLines}=createRequire(import.meta.url)(out),now=Date.parse('2026-10-21T12:00:00Z'),at='2026-10-21T11:00:00.000Z';
 const lines=(item,counts={})=>radarProviderLines({providers:[{key:'aviationstack',configured:true,lastOkAt:null,lastFailAt:null,lastHttpStatus:null,...item}],attemptDiagnostics:{providers:[{provider:'aviationstack',counts}]}},now);
 assert.equal(lines({lastFailAt:at,lastHttpStatus:429,lastProviderErrorKind:'monthly-quota',cooldownUntil:'2026-10-22T11:00:00.000Z'},{networkAttempts:3})[0].text,'Falhou às 21/10, 08:00: limite mensal atingido (HTTP 429) · em pausa até 22/10, 08:00 · 3 consultas, 0 com portão');
 assert.match(lines({lastFailAt:at},{networkAttempts:1,timeouts:1})[0].text,/sem resposta a tempo · 1 consulta,/);
 assert.match(lines({lastFailAt:at,lastProviderErrorKind:'access-error',cooldownUntil:at})[0].text,/chave ou permissão recusada$/,'an expired pause is not shown');
 assert.match(lines({lastFailAt:at,lastOkAt:'2026-10-21T11:30:00.000Z',lastProviderErrorKind:'rate-limit'})[0].text,/^Respondeu às 21\/10, 08:30$/,'a later success wins');
 assert.match(lines({})[0].text,/^Ainda não consultada/);
 assert.deepEqual(radarProviderLines({ok:true,configured:3},now),[],'public payload shows nothing');assert.deepEqual(lines({configured:false}),[]);
 assert.match(lines({lastFailAt:at,lastProviderErrorKind:'SYNTHETIC_PRIVATE'})[0].text,/falha na consulta/,'unknown category is never echoed');
 assert.match(fs.readFileSync('client/src/pages/Home.tsx','utf8'),/item\.id === '\/api\/radar-health' && radarProviderLines\(item\.payload\)/);
 assert.match(lines({lastOkAt:at,usage:{today:4,dailyLimit:60,last31Days:90,monthlyLimit:950}})[0].text,/cota usada: 4 de 60 hoje, 90 de 950 em 31 dias$/);
 const oag=radarProviderLines({providers:[{key:'oag',configured:true,enabled:false,oagUsage:{state:'unknown'}}],attemptDiagnostics:{providers:[{provider:'oag',counts:{networkAttempts:0}}]}},now);
 assert.match(oag[0].text,/desativada.*reservas locais indisponíveis.*consumo oficial não confirmado/);
 const known=radarProviderLines({providers:[{key:'oag',configured:true,enabled:true,oagUsage:{state:'known',today:1,last33Days:4,dailyLimit:30,monthlyLimit:950}}],attemptDiagnostics:{providers:[{provider:'oag',counts:{networkAttempts:1,matchedWithGateResults:1,cacheHits:3,coalescedReads:2}}]}},now);
 assert.match(known[0].text,/1 consulta desde reinício, 1 com portão, 3 cache, 2 compartilhadas.*1 de 30 hoje UTC, 4 de 950 em 33 dias/);
 console.log('PASS admin radar diagnostics: reason, pause, timeout, recovery, public and unknown payloads');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
