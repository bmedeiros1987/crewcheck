import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { CrewRoster } from '@/lib/pdfParser';
import { sendPendingRosters } from '@/lib/databaseClient';
import { announcePendingAccountRosters, PENDING_ACCOUNT_ROSTERS_EVENT, readPendingAccountRosters } from '@/lib/rosterAccountPending';
import './roster-account-pending-notice.css';

const RESULT_ID = 'roster-account-pending-result';

/** Says that an import is still only on this device and lets the person send it.
 * Sending is always a tap: replaying on its own could overwrite a newer import made
 * elsewhere or bring an old month back as the account's active roster.
 * It stays in the page flow, so it never covers the controls around it. */
export function RosterAccountPendingNotice({ roster }: { roster: CrewRoster }) {
  const [pending, setPending] = useState(() => readPendingAccountRosters().length > 0);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    const refresh = () => setPending(readPendingAccountRosters().length > 0);
    window.addEventListener(PENDING_ACCOUNT_ROSTERS_EVENT, refresh);
    return () => window.removeEventListener(PENDING_ACCOUNT_ROSTERS_EVENT, refresh);
  }, []);

  async function send() {
    setSending(true);
    try {
      const { sent, newerOnAccount, remaining } = await sendPendingRosters(roster);
      if (remaining) toast.error('O envio não foi confirmado. A escala continua neste aparelho.', { id: RESULT_ID });
      else if (sent) toast.success('Escala enviada para a sua conta.', { id: RESULT_ID });
      if (newerOnAccount) toast.message('Sua conta já tem uma importação mais nova desse mês. Se a deste aparelho for a certa, importe o PDF de novo.', { duration: 12000 });
    } catch {
      // The account changed while sending: nothing to report to the new one.
    } finally {
      setSending(false);
      announcePendingAccountRosters();
    }
  }

  if (!pending) return null;
  return <aside className="cc-roster-account-pending" role="status">
    <p><strong>Escala salva só neste aparelho</strong><span>Ela ainda não chegou à sua conta. Outros aparelhos podem mostrar a anterior.</span></p>
    <button type="button" disabled={sending} onClick={() => { void send(); }}>{sending ? 'Enviando…' : 'Enviar agora'}</button>
  </aside>;
}
