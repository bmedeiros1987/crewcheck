import { Mail, Map as MapIcon, Share2 } from 'lucide-react';
import './month-map-panel.css';

export function MonthMapActions({ onOpen, onPdf, onEmail }: { onOpen: () => void; onPdf: () => void; onEmail: () => void }) {
  return <div className="cc-month-actions">
    <button type="button" onClick={onOpen} aria-label="Abrir mapa"><MapIcon aria-hidden="true"/><span>Mapa</span></button>
    <button type="button" onClick={onPdf} aria-label="Compartilhar PDF"><Share2 aria-hidden="true"/><span>PDF</span></button>
    <button type="button" onClick={onEmail} aria-label="Enviar por e-mail"><Mail aria-hidden="true"/><span>E-mail</span></button>
  </div>;
}

export function MonthMapCities({ cities }: { cities: Array<{ code: string; name: string; count: number }> }) {
  return <ul className="cc-month-cities">{cities.map(({ code, name, count }) => <li key={code}>
    <b>{code}</b>
    {name !== code && <span>{name}</span>}
    <em aria-label={`${count} pousos e decolagens`}>{count}</em>
  </li>)}</ul>;
}
