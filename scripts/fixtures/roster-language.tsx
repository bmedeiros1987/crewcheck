import React, { useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { CREW_LANGUAGES, getSavedLanguage, installGlobalStaticTranslations, saveCrewLanguage, subscribeCrewLanguage, type CrewLanguage } from '../../client/src/lib/i18n';
import { rosterChangeCopy, rosterMessages } from '../../client/src/lib/rosterMessages';

// This object is never sent to the notification service or to the PDF parser.
const flight = Object.freeze({
  flight: 'LA1234', origin: 'BSB', destination: 'JPA', duty: 'DH', offset: '+1',
  source: 'iFlight', status: 'published', operationalDate: '2032-12-31',
  timezone: 'America/Sao_Paulo', departure: '23:40', arrival: '02:10',
});
const notice = Object.freeze({
  id: 'roster-import-change:2032:12:1', dedupeKey: 'roster-import-change:2032:12:1',
  category: 'roster', tone: 'atencao', priority: 'alta', systemNotification: 'never',
  title: 'Escala atualizada', detail: '1 dia com mudanças em relação à escala publicada.',
  action: Object.freeze({ label: 'Ver mudanças', view: 'compare' }),
  version: 'same-occurrence', reviewed: false, flight,
});
const operation = [
  flight.flight, flight.origin + '/' + flight.destination, flight.duty, flight.offset,
  flight.source, flight.status, flight.operationalDate, flight.timezone, flight.departure, flight.arrival,
].join(' · ');

function Fixture() {
  const language = useSyncExternalStore(subscribeCrewLanguage, getSavedLanguage);
  const message = rosterMessages(language);
  const copy = rosterChangeCopy(notice.flight, language);
  const [badFile, setBadFile] = useState('');
  return <main>
    <select id="language" aria-label={message('roster.language')} value={language}
      onChange={e => saveCrewLanguage(e.currentTarget.value as CrewLanguage)}>
      {CREW_LANGUAGES.map(code => <option key={code} value={code}>{code}</option>)}
    </select>
    <section data-i18n-skip="true">
      <label htmlFor="flight">{message('roster.search')}</label>
      <input id="flight" aria-label={message('roster.searchLabel')} placeholder={message('roster.searchPlaceholder')}/>
      <input type="file" id="pdf" aria-label={message('roster.pdfLabel')} onChange={e => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        setBadFile('');
        // Exercise a real file whose declared PDF type disagrees with the bytes.
        // This fixture only checks the signature, never imports or uploads a file.
        if (file) void file.slice(0, 5).text().then(signature => {
          if (input.files?.[0] === file && signature !== '%PDF-') setBadFile(file.name);
        });
      }}/>
      {badFile && <p role="alert">{message('roster.invalidPdf', { file: badFile })}</p>}
      <output id="notice">{JSON.stringify({ payload: notice, copy })}</output>
    </section>
    <p id="operation">{operation}</p>
    <h2 id="name">Saída</h2><p id="note">Escala</p><p id="server-detail">Alertas</p>
    <div className="cc-roster-heading"><section className="cc139-head"><h1>Escala</h1></section></div>
    <div className="cc-payment-overview">
      <header className="cc-financial-screen-head"><h2 data-financial-screen-heading="">Extrato</h2></header>
    </div>
    <nav className="cc-financial-screen-links"><button id="statement">Extrato</button></nav>
    <button data-crewcheck-fast-logout="true"><span id="sign-out">Sair</span></button>
    <article className="cc-history-card-v14339">
      <strong id="filename">Abrir escala</strong>
      <button className="primary" id="open">Abrir escala</button>
    </article>
    <section className="cz-database-status">
      <header><h2>Banco conectado</h2><p id="api">Escala</p></header>
      <div className="cz-routine-strip"><span/><span/><span id="db-name">Saída</span></div>
    </section>
    <nav className="cz-bottom-nav">
      <button><span id="legacy">Escala</span></button>
      <button translate="no"><span id="locked">Saída</span></button>
      <button data-i18n-skip="true"><span id="skipped">Alertas</span></button>
      <button contentEditable suppressContentEditableWarning><span id="editable">Escala</span></button>
      <button><span id="move">Saída</span></button>
      <button><span id="prototype">constructor</span></button>
    </nav>
  </main>;
}

installGlobalStaticTranslations();
createRoot(document.getElementById('root')!).render(<Fixture/>);
