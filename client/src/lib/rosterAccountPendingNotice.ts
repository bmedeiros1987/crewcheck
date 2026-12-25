import { toast } from 'sonner';
import type { CrewRoster } from './pdfParser';
import { sendPendingRosters } from './databaseClient';
import { readPendingAccountRosters } from './rosterAccountPending';

const TOAST_ID = 'roster-account-pending';
const RESULT_ID = 'roster-account-pending-result';

/** Says that an import is still only on this device and lets the person send it.
 * Sending is always a tap: replaying on its own could overwrite a newer import made
 * elsewhere or bring an old month back as the account's active roster. */
export function showPendingRosterNotice(currentRoster: () => CrewRoster): boolean {
  if (!readPendingAccountRosters().length) { toast.dismiss(TOAST_ID); return false; }
  toast.warning('Escala salva só neste aparelho', {
    id: TOAST_ID,
    duration: 20000, // comes back on the next opening while it is still pending
    description: 'Ela ainda não chegou à sua conta. Outros aparelhos podem mostrar a anterior.',
    action: { label: 'Enviar agora', onClick: (event) => { event.preventDefault(); void send(currentRoster); } },
  });
  return true;
}

let sending = false;
async function send(currentRoster: () => CrewRoster): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const { sent, newerOnAccount, remaining } = await sendPendingRosters(currentRoster());
    if (remaining) toast.error('O envio não foi confirmado. A escala continua neste aparelho.', { id: RESULT_ID });
    else if (sent) toast.success('Escala enviada para a sua conta.', { id: RESULT_ID });
    if (newerOnAccount) toast.message('Sua conta já tem uma importação mais nova desse mês. Se a deste aparelho for a certa, importe o PDF de novo.', { duration: 12000 });
    showPendingRosterNotice(currentRoster);
  } catch {
    // The account changed while sending: nothing to report to the new one.
    toast.dismiss(TOAST_ID);
  } finally { sending = false; }
}
