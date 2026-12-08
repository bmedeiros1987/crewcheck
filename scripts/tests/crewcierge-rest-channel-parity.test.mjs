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
