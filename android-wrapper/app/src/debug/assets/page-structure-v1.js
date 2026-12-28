/* Debug source set only. Descreve a estrutura da página visível, sem conteúdo pessoal.
 * Só palavras de rótulo conhecidas são mantidas; o resto vira forma (letra=a/A, número=9).
 * Valores de campos, links, imagens e outros atributos nunca são lidos. Nada é clicado nem enviado. */
(function pageStructure() {
'use strict';
const LINE_LIMIT = 260, REPEAT_LIMIT = 2, DEPTH_LIMIT = 40;
const KNOWN = new Set(('hotel hotels check in out checkin checkout pick up pickup drop off time times transport transportation shuttle to from the of and for '
  + 'airport reservation reservations confirmation confirmed status date dates layover layovers trip trips flight flights arriving arrival departure departing '
  + 'duty pairing id crew profile my travel details address phone provider transit minutes planned cancelled canceled pending today tomorrow upcoming past '
  + 'view menu home help settings calendar room rooms local utc number type name notes report rest city no none '
  + 'entrada saída saida transporte aeroporto reserva reservas confirmado confirmada data horário horario pernoite pernoites voo voos chegada partida '
  + 'telefone endereço endereco quarto hoje amanhã próximas proximas detalhes').split(' '));
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head']);
const shape = (text) => text.replace(/\p{Lu}/gu, 'A').replace(/\p{L}|\p{M}/gu, (letter) => (letter === 'A' ? 'A' : 'a')).replace(/\p{N}/gu, '9');
const label = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 80)
  .replace(/[\p{L}\p{M}\p{N}]+/gu, (word) => (KNOWN.has(word.toLowerCase()) ? word : shape(word)));
// Nome técnico: só letras, hífen e sublinhado; números e qualquer outro símbolo são mascarados.
const token = (value) => (/^[A-Za-z][\w-]{0,40}$/.test(value) ? value.replace(/\d/g, '9') : '?');
const TYPED = new Set(['textarea', 'select']); // Conteúdo escolhido pela pessoa: só o nome do campo.
const lines = [];
let cut = false;
function signature(element) {
  const id = element.id ? `#${token(element.id)}` : '';
  const classes = [...element.classList].slice(0, 5).map((name) => `.${token(name)}`).join('');
  const test = element.getAttribute('data-testid'), role = element.getAttribute('role');
  return element.localName + id + classes + (test ? `[testid=${token(test)}]` : '') + (role ? `[role=${token(role)}]` : '');
}
function visit(element, depth) {
  if (SKIP.has(element.localName)) return;
  if (lines.length >= LINE_LIMIT || depth > DEPTH_LIMIT) { cut = true; return; }
  if (TYPED.has(element.localName)) { lines.push(`${' '.repeat(depth)}${signature(element)}`); return; }
  const own = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => label(node.data)).filter(Boolean).join(' | ');
  lines.push(`${' '.repeat(depth)}${signature(element)}${own ? ` "${own}"` : ''}`);
  const seen = new Map();
  for (const child of [...(element.shadowRoot ? element.shadowRoot.children : []), ...element.children]) {
    const kind = signature(child), count = (seen.get(kind) || 0) + 1;
    seen.set(kind, count);
    if (count <= REPEAT_LIMIT) visit(child, depth + 1);
  }
  for (const [kind, count] of seen) if (count > REPEAT_LIMIT) lines.push(`${' '.repeat(depth + 1)}(+${count - REPEAT_LIMIT} ${kind})`);
}
// Do endereço, só nomes técnicos do caminho; trechos com número viram ? e parâmetros não entram.
const path = location.pathname.split('/').map((part) => (!part ? '' : /^[A-Za-z][A-Za-z-]{0,30}(?:\.aspx)?$/.test(part) ? part : '?')).join('/');
if (document.body) visit(document.body, 0);
return `Caminho: ${path}\n${lines.join('\n')}${cut ? '\n(cortado)' : ''}`;
})
