import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { replyToRestQuestion } from '../../server/concierge/rest-questions.mjs';

test('consultas de horário e transporte continuam no caminho operacional', () => {
  assert.equal(replyToRestQuestion('Qual o horário do transporte para minha apresentação?'), null);
  assert.equal(replyToRestQuestion('Que horas é meu pick-up e a APZ?'), null);
  assert.match(replyToRestQuestion('Pick-up conta como apresentação?'), /horários diferentes/);
});

test('backend preparado responde a mesma FAQ no app e no WhatsApp sem interpretar dados da escala', async () => {
  const source = fs.readFileSync('server.mjs','utf8');
  const start = source.indexOf("async function buildTelegramConciergeReply(text = ''");
  const end = source.indexOf('\n}',start)+2;
  assert(start >= 0 && end > start);
  const args = 'Preciso sempre de 13h de descanso?';
  const calls = [];
  const context = vm.createContext({replyToRestQuestion, stayMenuReply: async()=>({handled:false}),
    conciergePreferenceCommandV14336: async()=>{calls.push('fallback');throw Error('fallback');}});
  vm.runInContext(source.slice(start,end)+'\nglobalThis.answer=buildTelegramConciergeReply;',context);
  for (const channel of ['app','whatsapp']) {
    assert.equal(await context.answer(args,{channel},{roster:{rawText:'DO_NOT_READ_INTERNAL'}}),replyToRestQuestion(args));
  }
  assert.deepEqual(calls,[]);
  await assert.rejects(context.answer('Qual a minha escala?', {channel:'app'}),/fallback/);
  await assert.rejects(context.answer(args, {channel:'unrelated'}),/fallback/);
  assert.equal(calls.length,2);
  assert.match(source,/buildTelegramConciergeReply\(String\(body\.text \|\| body\.message \|\| ''\), \{ \.\.\.profile, channel: 'app' \}, snapshot\)/);
  assert.match(source,/configureWhatsAppConcierge\(async[\s\S]*?channel: 'whatsapp'[\s\S]*?ensureActive\(\);\s*const reply = await buildTelegramConciergeReply/);
});

const mixed = [
  'Qual o meu pick-up e quanto tempo de repouso vou ter?',
  'Quando sai a van e meu descanso de 13h foi suficiente?',
  'Qual o valor da minha diária e cumpri o repouso?',
  'Revisar conformidade do meu repouso mínimo',
  'Revisar RBAC e descanso mínimo',
];

test('FAQ não encerra perguntas combinadas antes da consulta existente', () => {
  for (const query of mixed) assert.equal(replyToRestQuestion(query), null, query);
  assert.match(replyToRestQuestion('Qual a diferença entre pick-up e apresentação?'), /horários diferentes/);
  assert.match(replyToRestQuestion('Tenho sempre 13h de repouso pelo ACT?'), /não são um mínimo geral/);
});

test('as perguntas combinadas preservam o roteamento no servidor preparado', async () => {
  const source = fs.readFileSync('server.mjs','utf8');
  const start = source.indexOf("async function buildTelegramConciergeReply(text = ''");
  const end = source.indexOf('\n}',start)+2;
  const seen = [];
  const scope = vm.createContext({replyToRestQuestion, stayMenuReply: async()=>({handled:false}),
    conciergePreferenceCommandV14336: async (input)=>{seen.push(input);return {handled:true,reply:'fluxo mantido'};},
    conciergeHumanizeReplyV14408:x=>x,conciergeFinalizeReplyV14354:x=>x});
  vm.runInContext(source.slice(start,end)+'\nglobalThis.answer=buildTelegramConciergeReply;',scope);
  for (const channel of ['app','whatsapp']) {
    for (const query of mixed) assert.equal(await scope.answer(query,{channel}), 'fluxo mantido');
  }
  assert.deepEqual(seen,[...mixed,...mixed]);
});

test('Telegram mantém a revisão explícita de conformidade na leitura de fatos', async () => {
  const {createTelegramMenu}=await import('../../server/concierge/telegram-menu.mjs');
  const profile={linked:true,channel:'telegram',chatType:'private',chatId:'42',email:'fixture@example.test'};
  let reads=0;const sent=[];
  const menu=createTelegramMenu({profile:async()=>profile, snapshot:async()=>{reads++;return {};},
    facts:()=>({summary:'Dados verificados neste resumo de teste.',signature:null}),
    send:async(id,text)=>sent.push(text)});
  await menu.text({chat:{id:42,type:'private'},from:{id:42},text:mixed[3]});
  assert.equal(reads,1);assert.equal(sent.length,1);assert.match(sent[0],/Dados verificados/);
});
