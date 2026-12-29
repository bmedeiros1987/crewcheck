import { useEffect, useState } from 'react';
import { isAuthenticated } from '../lib/authClient';
import { RELEASE_NOTES_SEEN_KEY, hasUnseenReleaseNotes, rememberReleaseNotes } from '../lib/releaseNotes';
import './whats-new-notice.css';

const HOME_PATHS = ['/', '/app', '/home'];

/** Uma faixa pequena por atualização, só na tela inicial, com sessão e sem outra janela aberta. */
export default function WhatsNewNotice() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let seen: string | null = null, returning = false;
    // O App grava esta chave num efeito posterior a este; aqui ela só existe se veio de uma visita anterior.
    try { seen = localStorage.getItem(RELEASE_NOTES_SEEN_KEY); returning = Boolean(localStorage.getItem('crewcheck_last_loaded_version')); } catch { return; }
    if (!hasUnseenReleaseNotes(seen, returning)) { if (!seen) rememberReleaseNotes(); return; }
    const timer = window.setInterval(() => {
      if (!isAuthenticated() || !HOME_PATHS.includes(window.location.pathname) || document.visibilityState !== 'visible') return;
      if (document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"],.cc-play-update-notice')) return;
      window.clearInterval(timer);
      setVisible(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);
  if (!visible) return null;
  return <aside className="cc-whats-new-notice" aria-label="CrewCheck atualizado" lang="pt-BR" data-i18n-skip="true">
    <strong role="status">App atualizado</strong>
    <a href="/atualizacoes" onClick={rememberReleaseNotes}>O que mudou</a>
    <button type="button" aria-label="Fechar" onClick={() => { rememberReleaseNotes(); setVisible(false); }}>×</button>
  </aside>;
}
