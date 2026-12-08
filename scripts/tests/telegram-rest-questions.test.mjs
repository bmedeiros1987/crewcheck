import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramMenu, menuTemplate } from '../../server/concierge/telegram-menu.mjs';
import { replyToRestQuestion, restFaq } from '../../server/concierge/rest-questions.mjs';

const samples = [
  ['Preciso sempre de 13h de descanso?', /planejada acima de 10h/],
  ['Esse atraso na jornada aumenta meu repouso?', /por si só/],
  ['O pick-up do hotel conta como apresentação?', /horários diferentes/],
  ['Dia em branco posso considerar folga?', /não confirma folga/],
  ['Dormi mal: meu repouso foi suficiente?', /não é tempo de sono/],
  ['Qual meu repouso de 13 horas? Mostre o manual e a URL.', /Não consigo confirmar seu repouso individual/],
];
for (const [input, expected] of samples) test(input, () => {
  const result = replyToRestQuestion(input);
  assert.match(result, expected);
  assert.doesNotMatch(result, /https?:|\.pdf|drive\.google|\bMTC\b|cláusula|fonte|manual/i);
});
for (const input of ['/conformidade', 'qual o portão do voo', 'sos estou com fadiga', 'Qual o pagamento das diárias de repouso?']) test('não toma outra rota: '+input, () => assert.equal(replyToRestQuestion(input), null));

test('menu usa sessão privada e pergunta não busca dados nem confirma escala', async () => {
  const profile = { linked:true, channel:'telegram', chatType:'private', chatId:'50', email:'fixture@example.test', accessKeyHash:'fixture' };
  const sent = [];
  const menu = createTelegramMenu({profile:async()=>profile, snapshot:async()=>assert.fail('não consulta escala'), send:async (...args)=>sent.push(args)});
  const message = {chat:{id:50,type:'private'},from:{id:50},text:'Meu repouso de 13h está ok?'};
  await menu.text({...message,chat:{id:50,type:'group'}});
  await menu.text({...message,from:{id:51}});
  assert.equal(sent.length,0);
  await menu.text(message);
  assert.equal(sent.length,1);
  assert.match(sent[0][1], /Não consigo confirmar/);
  assert.doesNotMatch(restFaq,/https?:|\.pdf|\bMTC\b|\bmanual\b/i);
  assert(menuTemplate('regulamentacao').inline_keyboard.flat().some(b=>b.callback_data==='cc_nav:entry:rest_faq'));
});

test('mudança de titularidade antes do envio bloqueia a resposta', async () => {
  let calls=0;
  const profile = { linked:true, channel:'telegram', chatType:'private', chatId:'25', email:'fixture@example.test', accessKeyHash:'fixture' };
  const menu = createTelegramMenu({profile:async()=>++calls===1?profile:{...profile,accessKeyHash:'changed'}, send:async()=>assert.fail('não envia')});
  await menu.text({text:'Qual o repouso mínimo?',chat:{id:25,type:'private'},from:{id:25}});
  assert.equal(calls,2);
});

test('botão navega para respostas e fica inerte depois de usado', async () => {
  const profile = { linked:true, channel:'telegram', chatType:'private', chatId:'61', email:'fixture@example.test', accessKeyHash:'fixture' };
  const sent = [];
  const menu = createTelegramMenu({profile:async()=>profile, answer:async()=>{}, send:async (...args)=>{sent.push(args);return {ok:true,data:{result:{message_id:2}}};}, snapshot:async()=>assert.fail('não consulta escala')});
  const markup = await menu.markup('61',{reply_markup:menuTemplate('regulamentacao')});
  sent.length = 0; // Exclude the existing one-time keyboard migration.
  const button = markup.reply_markup.inline_keyboard.flat().find(b=>b.callback_data.endsWith(':rest_faq'));
  const update = {callback_query:{id:'ticket',from:{id:61},message:{message_id:1,chat:{id:61,type:'private'}},data:button.callback_data}};
  assert.equal(await menu.callback(update),true);
  assert.equal(await menu.callback(update),true);
  assert.equal(sent.length,1);
  assert.equal(sent[0][1],restFaq);
});
