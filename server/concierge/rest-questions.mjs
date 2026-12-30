// Curated, read-only answers. Never echoes prompts or discloses source material.
// Individual calculations require authenticated operational inputs, not chat text.
const basics = {
  minimum: 'Para comissários da LATAM em tripulação simples, uma jornada planejada acima de 10h acrescenta 1h ao repouso aplicável. Um atraso, por si só, não aciona esse adicional. Treze horas não são um mínimo geral.',
  pickup: 'Pick-up e apresentação oficial são horários diferentes. Para a jornada seguinte, use a apresentação oficial no local indicado. Se a escala não deixar claro se o horário do hotel é só o traslado ou a apresentação, confirme com a Escala.',
  dayoff: 'Dia em branco não confirma folga. Confira se a folga e seu intervalo foram lançados na escala oficial.',
  sleep: 'Intervalo de repouso não é tempo de sono nem confirmação de aptidão. Se a fadiga estiver afetando sua capacidade para a jornada, consulte a Escala antes de se apresentar.',
};
const personal = 'Não consigo confirmar seu repouso individual por esta conversa. Confira no app o término da jornada, a disponibilidade do transporte para o repouso e a próxima apresentação oficial; se faltar algum dado, confirme com a Escala.';
export const restFaq = [basics.minimum, basics.pickup, basics.dayoff, basics.sleep].join('\n\n');

export function replyToRestQuestion(raw) {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  const q = raw.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  if (!q || /^\//.test(q) || /\b(emergencia|socorro|sos|incendio|fogo|roubo|metar|taf|atis|farmacia|hospital|diarias?|pagamento|holerite|conformidade|irregularidades?)\b/.test(q)) return null;
  // Explicit fact requests win over a public FAQ, even in a mixed question.
  const logistics = /\b(?:pick[ -]?up|traslado|transporte|van|apz|apresentacao)\b/.test(q);
  const timing = /\b(?:que horas|quando (?:e|sai|chega|sera|vai|me pega)|qual (?:e )?(?:(?:o|a) )?(?:(?:meu|minha) )?(?:horario|pick[ -]?up|apresentacao|apz))\b/.test(q);
  const explicitReview = /\b(?:revis(?:ar|e|ao)|verific(?:ar|a|acao)|analis(?:ar|e))\b/.test(q) && /\brbac\b/.test(q);
  if ((logistics && timing) || explicitReview) return null;
  const rest = /\b(repouso|descanso|fadiga)\b/.test(q);
  const answers = [];
  if (/\bfolga\b/.test(q) && /\b(em branco|sem programacao|vazi[oa])\b/.test(q)) answers.push(basics.dayoff);
  if (/\b(pick[ -]?up|traslado|transporte)\b/.test(q) && (rest || /\b(apz|apresentacao)\b/.test(q) && /\b(conta|contam|diferenca|mesmo|vale|equivale)\b/.test(q))) answers.push(basics.pickup);
  if (rest && (/(?:\b13\s*(?:horas|h)\b|\btreze\s+horas\b|\badicional\b|\bminimo\b)/.test(q)
    || /\b(jornada|atraso)\b/.test(q) && /\b(act|planejad[ao]|atraso)\b/.test(q))) answers.push(basics.minimum);
  if (rest && /\b(sono|dormi|cansad[oa]|fadiga)\b/.test(q)) answers.push(basics.sleep);
  if (rest && /\b(meu|minha|cumpri|cumpro|suficiente|posso voar|quando posso|quantas horas|tenho direito)\b/.test(q)) answers.push(personal);
  return answers.length ? answers.join('\n\n') : null;
}
