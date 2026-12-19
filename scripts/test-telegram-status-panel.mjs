import assert from 'node:assert/strict';
import test from 'node:test';
import { createTelegramMenu, formatTelegramStatus, menuTemplate, telegramStatusFromRoster } from '../server/concierge/telegram-menu.mjs';

const t = Date.parse('2026-01-07T15:00:00Z');
const when = new Date(t);
const sample = (extra = {}) => ({
  code: 'VOO', start: new Date(t + 3600000), startTime: '13:00', endTime: '15:00',
  legs: [{flightNumber: 'LA 1234', origin: 'BSB', destination: 'GYN', gate: '44'}],
  day: {dutyReport: '13:00', dutyReportSource:'published', dutyDebrief:'15:00', dutyDebriefSource:'published'}, ...extra
});
test('status labels roster gate as provisional, and never infers presentation from departure', () => {
  const build = (program, allowed = true) => formatTelegramStatus(telegramStatusFromRoster({}, {roster: {}}, when,
    { accessMatches: () => allowed, selectProgram: () => program }));
  assert.match(build(sample()), /LA1234 · BSB → GYN/);
  assert.match(build(sample()), /Apresentação: 13:00/);
  assert.match(build(sample()), /Portão na escala: 44 · Pode mudar/);
  assert.match(build(sample()), /Saída Inteligente: consulte pelo botão Saída/);
  assert.match(build(sample()), /Pick-up: não confirmado/);
  assert.doesNotMatch(build(sample({legs:[{flightNumber:'LA1234',origin:'BSB',destination:'GYN',gate:'<script>',terminal:'T1'}]})), /<script>|Terminal/);
  assert.match(build(sample({legs:[{flightNumber:'LA1234',origin:'BSB',destination:'GYN',gate:'44',terminal:'Terminal 1',departureTime:'14:20'}]})), /Partida na escala: 14:20[\s\S]*Portão na escala: 44 · Terminal 1 · Pode mudar/);
  assert.doesNotMatch(build(sample({day:{}})), /Apresentação/);
  const sameClock = { flightNumber:'LA1234',origin:'BSB',destination:'GYN',departureTime:'13:00' };
  for (const dutyReportSource of ['estimated', 'unknown', undefined]) {
    const card = build(sample({day:{dutyReport:'13:00',dutyReportSource},legs:[sameClock]}));
    assert.match(card, /Partida na escala: 13:00/);
    assert.doesNotMatch(card, /Apresentação/);
  }
  assert.doesNotMatch(build(sample({start:new Date(t - 1000),day:{dutyDebrief:'15:00',dutyDebriefSource:'estimated'}})), /Fim na escala/);
  const active = build(sample({start:new Date(t - 1000)}));
  assert.doesNotMatch(active, /LA1234/);
  assert.match(active, /Fim na escala: 15:00[\s\S]*Limite de jornada: não verificado/);
  assert.doesNotMatch(build(sample()), /Limite de jornada/);
  assert.doesNotMatch(build(sample(), false), /LA1234|13:00/);
  assert.match(build(null), /não confirma folga/i);
  const hsb = build(sample({code:'HSB', legs:[]}));
  assert.match(hsb, /Sobreaviso em casa/);
  assert.doesNotMatch(hsb, /Apresentação|Pick-up/);
  assert.match(hsb, /Saída Inteligente: não se aplica/);
});
test('status distinguishes the saved copy, roster gate and expired radar evidence', () => {
  const build = (updatedAt, fields = {}) => formatTelegramStatus(telegramStatusFromRoster({}, { updatedAt, roster: {} }, when, {
    accessMatches: () => true,
    selectProgram: () => sample({ legs: [{ ...sample().legs[0], ...fields }] }),
  }));
  for (const stamp of [undefined, '2026-01-06', '2026-02-30T13:00:00Z', new Date(t + 1).toISOString()]) {
    assert.match(build(stamp), /Atualização da cópia indisponível/);
  }
  const expired = {
    terminal: 'T9', radarUpdatedAt: when.toISOString(),
    radarEvidence: { gate: '98', sourceObservedAt: new Date(t - 31 * 60_000).toISOString(), validUntil: new Date(t - 60_000).toISOString() },
  };
  const card = build('2026-01-07T02:59:59Z', expired);
  assert.match(card, /06\/01\/2026.*desatualizada/);
  assert.match(card, /Portão na escala: 44 · Pode mudar/);
  assert.match(card, /Radar: observação antiga/);
  assert.doesNotMatch(card, /98|Terminal 9/);
  const noGate = build(when.toISOString(), { gate: '' });
  assert.match(noGate, /Portão indisponível na escala/);
  assert.doesNotMatch(noGate, /desatualizada|observação antiga/);
});

test('a recent preference write cannot make a past roster current', () => {
  const roster = { days: [{date: '05/01/2026'}, {date: '06/01/2026'}] };
  const data = telegramStatusFromRoster({}, {updatedAt:when.toISOString(), roster}, when, {
    accessMatches: () => true, selectProgram: () => null,
  });
  assert.match(formatTelegramStatus(data), /Escala antiga[\s\S]*não confirma folga/);
});

test('status has two-column shortcuts and keeps the existing menu accessible', () => {
  const a = menuTemplate('status').inline_keyboard;
  assert.deepEqual(a.map(r => r.length), [2,2,2,2,2]);
  assert.deepEqual(a.flat().map(b=>b.callback_data.split(':').at(-1)), ['escala','portao','saida','hoteis','conformidade','rotina','weather','home','status_refresh','reset']);
  assert.ok(menuTemplate().inline_keyboard.flat().some(b => b.text.includes('Emergência')));
});
test('private status opens, refresh edits that same message, and a changed owner gets no data', async () => {
  const sent = [], edited = [];
  let current = { linked:true, channel:'telegram', chatType:'private', chatId:'100', email:'example@example.test', accessKeyHash:'example-v1' };
  let snapshot = { roster:{} };
  let rotate = false;
  const menu = createTelegramMenu({
    pilot: () => true,
    profile: async () => current,
    snapshot: async () => { if (rotate) current = {...current, accessKeyHash:'example-v2'}; return snapshot; },
    status: (profile, s, date) => telegramStatusFromRoster(profile, s, date, { accessMatches: () => true, selectProgram: () => s.record }),
    answer: async () => {},
    send: async (chat, text, extra) => {
      const markup = await menu.markup(chat, extra);
      if (!markup) return {ok:false};
      const message_id = sent.length + 1;
      sent.push({chat, text, markup, message_id});
      return {ok:true, data:{result:{message_id}}};
    },
    edit: async (chat, message_id, text, markup) => {
      edited.push({chat, message_id, text, markup});
      return {ok:true};
    }
  }, () => t);
  const message = { chat:{id:100,type:'private'}, from:{id:100}, text:'/status' };
  assert.equal(await menu.text({...message, chat:{id:100,type:'group'}}), false);
  assert.equal(await menu.text({...message, text:'/menu'}), false, 'legacy menu stays with the existing router');
  assert.equal(sent.length, 0);
  snapshot.record = sample();
  assert.equal(await menu.text(message), true);
  const panel = sent.at(-1);
  assert.match(panel.text, /LA1234/);
  const button = panel.markup.reply_markup.inline_keyboard.at(-1)[0];
  snapshot.record = sample({day:{dutyReport:'14:00',dutyReportSource:'published'}});
  const update = { callback_query:{ id:'one', from:{id:100}, data:button.callback_data,
    message:{chat:message.chat, message_id:panel.message_id, text:panel.text} } };
  assert.equal(await menu.callback(update), true);
  assert.equal(edited.length, 1);
  assert.equal(edited[0].message_id, panel.message_id);
  assert.match(edited[0].text, /14:00/);
  assert.equal(sent.at(-1), panel);
  assert.equal(await menu.callback(update), true);
  assert.equal(edited.length, 1);
  rotate = true;
  const sentBefore = sent.length;
  assert.equal(await menu.text(message), true);
  assert.equal(sent.length, sentBefore);
});

test('published rest remains today and upcoming duty appears only inside the 24h and 3h boundaries', () => {
  const today = '07/01/2026';
  const apz = new Date('2026-01-08T01:40:00-03:00');
  const program = sample({
    start: apz, startTime:'01:40',
    day: { date:'08/01/2026', dutyReport:'01:40', dutyReportSource:'published' }
  });
  const card = (at, days=[{date:today,type:'DO',legs:[]}], records=[program], current=program) =>
    formatTelegramStatus(telegramStatusFromRoster({}, {roster:{days}}, new Date(at), {
      accessMatches:()=>true, selectProgram:()=>current, listPrograms:()=>records
    }));
  assert.doesNotMatch(card('2026-01-07T01:39:59-03:00'), /Próxima programação/);
  const preview = card('2026-01-07T01:40:00-03:00');
  assert.match(preview, /Hoje: Folga na escala[\s\S]*Próxima programação: quinta-feira, 08\/01\/2026 · 01:40 \(Brasília\)/);
  assert.doesNotMatch(preview, /Portão|pick-up/i);
  const near = card('2026-01-07T22:40:00-03:00');
  assert.match(near, /Hoje: Folga[\s\S]*Portão na escala: 44 · Pode mudar/);
  assert.match(near, /Pick-up: não confirmado/);
  assert.doesNotMatch(card('2026-01-07T22:39:59-03:00'), /Portão/);
  assert.doesNotMatch(card('2026-01-08T00:00:00-03:00'), /Hoje: Folga/);
  assert.match(card('2026-01-07T22:40:00-03:00', [{date:today,type:'VC',legs:[]},{date:'08/01/2026',type:'VC',legs:[]}]),
    /Hoje: Férias na escala · até 08\/01\/2026[\s\S]*ainda não confirmada/);
  assert.doesNotMatch(card('2026-01-07T22:40:00-03:00', [{date:today,type:'OFF',legs:[]}]), /Hoje: Folga/);
  assert.doesNotMatch(card('2026-01-07T22:40:00-03:00', [], [], null), /Hoje: Folga|Hoje: Férias/);
  assert.match(card('2026-01-07T22:40:00-03:00', [{date:today,type:'FR',legs:[]}],
    [{...program,day:{...program.day,dutyReportSource:'inferred'}}]), /ainda não confirmada/);
  assert.match(card('2026-01-07T22:40:00-03:00', [{date:today,type:'FR',legs:[]}],
    [{...program,day:{...program.day,dutyReportSource:undefined}}]), /ainda não confirmada/);
});

test('reset in a guided question opens help; expired menus can recover by command without reading the roster', async () => {
  let now = t; let reads = 0; let replies = 0;
  const sent = [];
  const profile = {linked:true,channel:'telegram',chatType:'private',chatId:'100',email:'test@example.test',accessKeyHash:'test'};
  const menu = createTelegramMenu({
    pilot: () => true,
    profile: async () => profile,
    snapshot: async () => { reads++; return null; },
    reply: async () => { replies++; return 'unexpected'; },
    answer: async () => {},
    send: async (chat, text, extra) => {
      const markup = await menu.markup(chat, extra);
      const message_id = sent.length + 1, date = Math.floor(now/1000);
      sent.push({text, markup, message_id, date});
      return {ok:true,data:{result:{message_id,date}}};
    },
  }, ()=>now);
  const chat={id:100,type:'private'}, from={id:100};
  const msg = (text, extra={})=>({chat,from,text,message_id:sent.length+10,date:Math.floor(now/1000),...extra});
  const button = (panel,label)=>panel.markup.reply_markup.inline_keyboard.flat().find(b=>b.text===label);
  const press=(panel,label,id)=>menu.callback({callback_query:{id,from,data:button(panel,label).callback_data,
    message:{chat,text:panel.text,message_id:panel.message_id}}});
  await menu.text(msg('/status'));
  await press(sent.at(-1),'🚪 Portão','portao');
  const question = sent.at(-1);
  assert.match(question.text,/Digite o voo/);
  const scopeBefore = reads;
  await press(question,'♻️ Reiniciar','reset');
  assert.match(sent.at(-1).text,/Consulta reiniciada/);
  assert.match(sent.at(-1).text,/Sou o CrewCierge/);
  assert.equal(await menu.text(msg('LA1234')), false, 'old question is no longer able to route');
  const sends = sent.length;
  // Reiniciar is the escape hatch: an old copy still opens one fresh menu.
  await press(question,'♻️ Reiniciar','replay');
  assert.equal(sent.length,sends+1);
  assert.match(sent.at(-1).text,/Consulta reiniciada/);
  assert.equal(replies,0);
  now+=60*60_000;
  assert.equal(await menu.text(msg('/reiniciar')),true);
  assert.match(sent.at(-1).text,/Consulta reiniciada/);
  assert.equal(reads,scopeBefore);
  assert.equal(await menu.text(msg('/reiniciar',{chat:{id:100,type:'group'}})),false);
});

test('pilot is off by default, scoped to one linked private account, and revocable', async () => {
  let enabled = false, reads = 0, replacement = false;
  const sends = [], answers = [];
  const info = id => ({ chat:{id,type:'private'}, from:{id} });
  const statusButtons = keyboard => keyboard.inline_keyboard.flat().filter(b => /:(status|status_refresh|reset)$/.test(b.callback_data || ''));
  const menu = createTelegramMenu({
    profile: async ({chat}) => ({ chatId:chat.id, chatType:chat.type, channel:'telegram', linked:true,
      email:chat.id === 101 && !replacement ? 'pilot@example.test' : 'other@example.test' }),
    pilot: p => enabled && p.chatId === 101 && p.email === 'pilot@example.test',
    snapshot: async () => { reads++; return {}; },
    answer: async (_id, text) => answers.push(text),
    send: async (id, text, extra = {}) => {
      const decorated = await menu.markup(id, extra);
      if (!decorated) return {ok:false};
      sends.push({id,text,decorated});
      return {ok:true,data:{result:{message_id:sends.length,date:100}}};
    },
  });
  const home = async id => menu.markup(id,{reply_markup:menuTemplate()});
  const old = action => 'cc_nav:v1:0123456789abcdef01234567:' + action;
  const tap = (id, data) => menu.callback({callback_query:{id:'fixture',message:info(id),from:{id},data}});
  assert.equal(statusButtons((await home(101)).reply_markup).length,0);
  await menu.text({...info(101),text:'/status'});
  assert.equal(reads,0);
  enabled = true;
  const [pilotButton] = statusButtons((await home(101)).reply_markup);
  assert.ok(pilotButton);
  assert.equal(statusButtons((await home(202)).reply_markup).length,0);
  assert.ok((await home(202)).reply_markup.inline_keyboard.flat().some(b=> b.text === '📅 Programação'));
  for (const input of ['/status','/Reiniciar@CrewBot']) {
    assert.equal(await menu.text({...info(202),text:input}),true);
    assert.match(sends.at(-1).text,/\/ajuda/);
  }
  for (const cb of [pilotButton.callback_data, ...['status','status_refresh','reset'].map(old)]) {
    await tap(202, cb);
    assert.match(answers.at(-1),/teste/);
  }
  assert.equal(reads,0);
  await tap(101,pilotButton.callback_data);
  assert.equal(reads,1);
  await menu.text({...info(101),text:'/reiniciar'});
  assert.match(sends.at(-1).text,/Consulta reiniciada/);
  replacement=true;
  await tap(101,old('status_refresh'));
  assert.match(answers.at(-1),/teste/);
  replacement=false;
  enabled=false;
  await tap(101,old('reset'));
  assert.match(answers.at(-1),/teste/);
  assert.equal(reads,1);
});
