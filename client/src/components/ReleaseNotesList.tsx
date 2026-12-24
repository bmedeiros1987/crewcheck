import type { ReleaseNote } from '../lib/releaseNotes';

export default function ReleaseNotesList({ notes, technical = false }: { notes: ReleaseNote[]; technical?: boolean }) {
  return <>{notes.map(note => <article key={note.id} className="cc-release-note">
    <h3>{note.title}</h3>
    <p><small>Publicado em {note.date}</small></p>
    <ul>{note.items.map(item => <li key={item}>{item}</li>)}</ul>
    {technical && <details><summary>Detalhes técnicos (admin)</summary><ul>{note.technical.map(item => <li key={item}>{item}</li>)}</ul></details>}
  </article>)}</>;
}
