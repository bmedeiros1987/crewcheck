import { useEffect, useRef, useState } from 'react';
import { isAuthenticated } from '../lib/authClient';
import { RELEASE_NOTES_SEEN_KEY, releaseNotes, unseenReleaseNotes, type ReleaseNote } from '../lib/releaseNotes';
import ReleaseNotesList from './ReleaseNotesList';
import './whats-new-dialog.css';

const HOME_PATHS = ['/', '/app', '/home'];
function remember() { try { localStorage.setItem(RELEASE_NOTES_SEEN_KEY, releaseNotes[0].id); } catch { /* Sem armazenamento, nada é anunciado. */ } }

/** Abre uma vez por atualização, só na tela inicial, com sessão e sem outra janela aberta. */
export default function WhatsNewDialog({ technical = false }: { technical?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const [notes, setNotes] = useState<ReleaseNote[]>([]);

  useEffect(() => {
    let seen: string | null = null, returning = false;
    // O App grava esta chave num efeito posterior a este; aqui ela só existe se veio de uma visita anterior.
    try { seen = localStorage.getItem(RELEASE_NOTES_SEEN_KEY); returning = Boolean(localStorage.getItem('crewcheck_last_loaded_version')); } catch { return; }
    const pending = unseenReleaseNotes(seen, returning);
    if (!pending.length) { if (!seen) remember(); return; }
    const timer = window.setInterval(() => {
      if (!isAuthenticated() || !HOME_PATHS.includes(window.location.pathname) || document.visibilityState !== 'visible') return;
      if (document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]')) return;
      window.clearInterval(timer);
      setNotes(pending);
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => { if (notes.length && !dialog.current?.open) { dialog.current?.showModal(); confirm.current?.focus(); } }, [notes]);

  if (!notes.length) return null;
  return <dialog ref={dialog} className="cc-whats-new" aria-labelledby="cc-whats-new-title" lang="pt-BR" data-i18n-skip="true" onCancel={remember} onClose={() => { remember(); setNotes([]); }}>
    <h2 id="cc-whats-new-title">O que mudou no CrewCheck</h2>
    <div className="cc-whats-new-body" tabIndex={0} role="region" aria-label="Lista de novidades"><ReleaseNotesList notes={notes} technical={technical} /></div>
    <div className="cc-whats-new-actions"><a href="/atualizacoes" onClick={remember}>Ver todas</a><button ref={confirm} type="button" onClick={() => { remember(); dialog.current?.close(); }}>Entendi</button></div>
  </dialog>;
}
