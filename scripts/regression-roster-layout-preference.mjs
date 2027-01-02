import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import React from 'react';
const code = ts.transpileModule(fs.readFileSync('client/src/lib/rosterLayoutPreference.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const { readRosterLayout: read, saveRosterLayout: save, rosterLayoutKey: key, readRosterZoom: zoom } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const data = new Map();
const storage = { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
assert.equal(read(storage,'A'), 'cards');
assert.equal(save(storage,'A','list'), true);
assert.equal(read(storage,'A'), 'list');
assert.equal(read(storage,'B'), 'cards');
assert.equal(save(storage,'A','aims'), true);
assert.equal(read(storage,'A'), 'aims');
assert.equal(read(storage,'B'), 'cards');
assert.equal(save(storage,'A','calendar'), true);
assert.equal(read(storage,'A'), 'calendar');
assert.equal(read(storage,'B'), 'cards');
assert.equal(save(storage,'A','document'), true);
assert.equal(read(storage,'A'),'aims');
data.set(key('A'), JSON.stringify({version:1,layout:'document',zoom:'day'}));
assert.equal(read(storage,'A'),'aims','legacy document becomes the single AIMS mode');
assert.equal(zoom(storage,'A'),'day','legacy zoom survives');
assert.equal(save(storage,'A','aims','month'),true);
assert.equal(read(storage,'B'),'cards');
assert.equal(save(storage,null,'list'), false);
assert.equal(read(storage,null), 'cards');
for (const raw of ['invalid', '{"version":2,"layout":"list"}', '{"version":1,"layout":"unknown"}']) {
  data.set(key('A'), raw); assert.equal(read(storage,'A'), 'cards');
}
const blocked = { getItem() { throw Error(); }, setItem() { throw Error(); }, removeItem() {} };
assert.equal(read(blocked,'A'), 'cards');
assert.equal(save(blocked,'A','list'), false);
assert.equal(save(storage,'A','cards'), true);
assert.equal(read(storage,'A'), 'cards');
const prepared = fs.readFileSync('client/src/components/v1391/RosterLaunchView.tsx','utf8');
assert.ok(prepared.includes('data-roster-layout={layout}'), 'selector must survive canonical preparation');
// Evaluate the actual format control JSX, independent of select/button markup.
// Browser companion verifies focus, keyboard activation, layout and reload.
const ast=ts.createSourceFile('RosterLaunchView.tsx',prepared,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let formatControl;
function findControl(node){if(ts.isJsxElement(node)&&node.openingElement.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.getText(ast)==='aria-label'&&p.initializer&&ts.isStringLiteral(p.initializer)&&p.initializer.text==='Formato da escala')){assert.equal(formatControl,undefined,'one format control');formatControl=node;}ts.forEachChild(node,findControl);}findControl(ast);assert.ok(formatControl,'named format control exists');
const formats=ast.statements.find(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>d.name.getText(ast)==='rosterFormats'));
assert.ok(formats,'shortcuts and the dialog share format definitions');
const controls={};vm.runInNewContext(ts.transpileModule(formats.getText(ast)+'\nexport const render=(layout,choose,closeOptions)=>('+formatControl.getText(ast)+');',{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React}}).outputText,{exports:controls,React,LayoutGrid:'svg',List:'svg',FileText:'svg',CalendarDays:'svg'});
const names={cards:'Formato Completa',list:'Formato Simplificada',aims:'Formato AIMS · CrewCheck AIMS',calendar:'Formato Agenda · Calendário'};
for(const selected of Object.keys(names)){
 assert.equal(save(storage,'A',selected),true);let closed=0;const group=controls.render(read(storage,'A'),next=>assert.equal(save(storage,'A',next),true),()=>{closed++});assert.equal(group.props.role,'group');assert.equal(group.props['aria-label'],'Formato da escala');const buttons=React.Children.toArray(group.props.children);assert.equal(buttons.length,4,'four existing formats, no duplicate Document');
 for(const [value,name]of Object.entries(names)){const button=buttons.find(b=>b.props['data-roster-layout-choice']===value);assert.ok(button,`format ${value} remains reachable`);assert.equal(button.type,'button');assert.equal(button.props.type,'button');assert.notEqual(button.props.disabled,true);assert.ok((button.props.tabIndex??0)>=0,'choice remains keyboard-focusable');assert.equal(button.props['aria-label'],name);assert.equal(button.props['aria-pressed'],value===selected);assert.equal(typeof button.props.onClick,'function');const previous=closed;button.props.onClick();assert.equal(closed,previous+1,'format closes immediately');assert.equal(read(storage,'A'),value,'actual handler passes the selected format');assert.equal(read(storage,'B'),'cards','other account untouched');}
}

assert.ok(prepared.includes('<AimsDocumentView events={visibleEvents}'), 'AIMS uses the existing document projection');
assert.ok(!prepared.includes('<option value="document">'), 'no duplicate Document option');
// The calendar shows the filtered events, counts the whole period and keeps every operational event for details.
assert.ok(prepared.includes('const operationalEvents = useMemo(() => allOrdered.filter(event => !event.restContinuation), [allOrdered]);'), 'visual continuation must not enter operational context');
assert.ok(prepared.includes('<CalendarRosterView operationalEvents={operationalEvents} events={filterRosterEvents(ordered, categoryFilter.filter)} periodEvents={ordered} filtered={categoryFilter.filter !== \'all\'} month={selectedMonth} zoom={zoom} selectedDay={activeDay} onSelectDay={selectDay}/>'), 'calendar must use its own renderer');

assert.ok(prepared.includes('data-roster-iso={group.iso}'), 'date navigation remains reachable');
const aimsTable = fs.readFileSync('client/src/components/v1391/AimsRosterTable.tsx', 'utf8');
for (const heading of ["<small>{event.restContinuation ? 'Continuação' : 'Atividade'}</small>", 'Apresentação', 'Origem', 'Partida / início', 'Destino', 'Chegada / fim', 'Detalhes publicados']) {
  assert.ok(aimsTable.includes(heading), `missing published AIMS field: ${heading}`);
}
assert.doesNotMatch(prepared, /cc-roster-source-code|Dados da fonte/, 'normal Complete and Simplified-detail views omit the redundant source disclosure');
assert.doesNotMatch(aimsTable, /cc-aims-source-details|Dados da fonte/, 'AIMS daily fields omit redundant raw source row');
assert.ok(aimsTable.includes('{card.note}'), 'source-derived uncertainty and continuity note remain where applicable');
assert.ok(aimsTable.includes('<p>{details(event)}</p>'), 'explicit expanded details retain source context');
assert.ok(aimsTable.includes('const publishedCount = events.filter(event => !event.restContinuation).length;'), 'continuation is not a published activity');
assert.ok(aimsTable.includes('const item = !event.restContinuation && event.canonical ? publication'), 'continuation cannot be joined to publication history');
assert.ok(aimsTable.includes('className="cc-aims-days"'), 'AIMS must group each published day in a vertical column');
assert.ok(aimsTable.includes('<dl className="cc-aims-published-fields">'), 'published values need semantic labels');
assert.doesNotMatch(aimsTable, /cc-aims-roster-scroll|<table>/, 'AIMS must not require horizontal field scrolling');
assert.ok(aimsTable.includes('data-roster-iso={iso}'), 'AIMS rows must preserve date navigation');
assert.doesNotMatch(aimsTable, /finance|salary|perDiem|parser/i, 'AIMS renderer must not invent finance or parser logic');
const calendar = fs.readFileSync('client/src/components/v1391/CalendarRosterView.tsx', 'utf8');
assert.ok(calendar.includes('<table>'), 'calendar must be a semantic monthly table');
assert.ok(calendar.includes("const weekDays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']"), 'calendar must keep the full Monday-to-Sunday week');
assert.ok(calendar.includes('data-roster-iso={iso}'), 'calendar cells must preserve date navigation');
assert.ok(calendar.includes('dayEvents.map((event, index)'), 'calendar must render every event in each day');
assert.doesNotMatch(calendar, /dayEvents\.slice\(0,\s*\d+\)/, 'calendar must not hide valid events behind an arbitrary cap');
assert.doesNotMatch(calendar, /finance|salary|perDiem|parser/i, 'calendar renderer must not invent finance or parser logic');
const layoutCss = fs.readFileSync('client/src/components/v1391/roster-layout.css', 'utf8');
assert.match(layoutCss, /data-roster-layout="list"[\s\S]*display: flex !important;/, 'list mode must win the premium stylesheet cascade');
assert.match(layoutCss, /\.cc-roster-layout-reset[\s\S]*min-height: 44px;/, 'reset action must keep the mobile touch target');
console.log('PASS: account isolation, reload, reset, accessible Cards/List/AIMS/Calendar picker, complete calendar and prepared integration');

assert.equal(zoom(storage, 'A'), 'month');
assert.equal(save(storage, 'A', 'aims', 'day'), true);
assert.equal(zoom(storage, 'A'), 'day');
assert.equal(zoom(storage, 'B'), 'month');
assert.equal(save(storage, 'A', 'calendar'), true);
assert.equal(zoom(storage, 'A'), 'day', 'changing layout preserves zoom');
assert.equal(save(storage, 'A', 'cards', 'month'), true);
assert.equal(zoom(storage, 'A'), 'month');
assert.equal(zoom(blocked, 'A'), 'month');
assert.equal(save(storage, null, 'aims', 'day'), false);
assert.equal(save(storage, 'A', 'aims', 'week'), false);
console.log('PASS: backward-compatible month/day preference, reload, reset, account isolation and blocked storage');
