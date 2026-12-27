/** Novidades de cada publicação. O texto fica em client/public/novidades.json, da mais recente para a mais antiga,
 *  e só é baixado ao abrir "O que mudou": assim não pesa no app e já descreve a versão nova antes de atualizar.
 *  `items` é o texto do usuário: simples e sem termos técnicos. `technical` só aparece para o admin.
 *  Ao publicar, acrescente a entrega no início do JSON e repita o id aqui. */
export type ReleaseNote = { id: string; date: string; title: string; items: string[]; technical: string[] };

export const LATEST_RELEASE_NOTE_ID = '2026-12-27-retrospectiva-mensal';
export const RELEASE_NOTES_SEEN_KEY = 'crewcheck:release-notes:seen:v1';

export async function loadReleaseNotes(): Promise<ReleaseNote[]> {
  const response = await fetch('/novidades.json', { cache: 'no-store' });
  const notes = response.ok ? await response.json() : null;
  if (!Array.isArray(notes) || !notes.length) throw new Error('Novidades indisponíveis');
  return notes;
}

export function rememberReleaseNotes() {
  try { localStorage.setItem(RELEASE_NOTES_SEEN_KEY, LATEST_RELEASE_NOTE_ID); } catch { /* Sem armazenamento, nada é anunciado. */ }
}
/** Quem abre o app pela primeira vez não tem um "antes" para comparar, então nada é anunciado. */
export function hasUnseenReleaseNotes(seen: string | null, returning: boolean): boolean {
  return seen ? seen !== LATEST_RELEASE_NOTE_ID : returning;
}
