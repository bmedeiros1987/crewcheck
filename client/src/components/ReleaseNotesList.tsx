import { useEffect, useState } from 'react';
import { loadReleaseNotes, rememberReleaseNotes, type ReleaseNote } from '../lib/releaseNotes';

/** A mais recente aberta; as anteriores ficam recolhidas. */
export default function ReleaseNotesList({ technical = false }: { technical?: boolean }) {
  const [notes, setNotes] = useState<ReleaseNote[]>([]);
  const [failed, setFailed] = useState(false);
  const load = () => { setFailed(false); loadReleaseNotes().then(next => { setNotes(next); rememberReleaseNotes(); }).catch(() => setFailed(true)); };
  useEffect(load, []);
  if (failed) return <p role="alert">Não foi possível abrir as novidades. <button type="button" onClick={load}>Tentar de novo</button></p>;
  if (!notes.length) return <p role="status">Carregando…</p>;
  return <>{notes.map((note, index) => <details key={note.id} className="cc-release-note" open={index === 0}>
    <summary><strong>{note.title}</strong> <small>{note.date}</small></summary>
    <ul>{note.items.map(item => <li key={item}>{item}</li>)}</ul>
    {technical && <details><summary>Detalhes técnicos (admin)</summary><ul>{note.technical.map(item => <li key={item}>{item}</li>)}</ul></details>}
  </details>)}</>;
}
