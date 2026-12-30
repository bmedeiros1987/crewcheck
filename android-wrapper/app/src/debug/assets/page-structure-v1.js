/* Debug source set only. Descreve a estrutura do que está visível na página, sem conteúdo pessoal.
 * Tudo é recusado por padrão: palavra, nome técnico, tag, papel ou trecho do endereço só sai se estiver
 * nas listas abaixo. O resto vira forma (Xx, XXX, 99:99) ou apelido local (x1, x2).
 * Campos, links, imagens e outros atributos nunca são lidos. Nada é clicado nem enviado. */
(function pageStructure() {
'use strict';
const LINE_LIMIT = 260, TEXT_LIMIT = 80, REPEAT_LIMIT = 2, DEPTH_LIMIT = 40, OUTPUT_LIMIT = 14000;
const set = (words) => new Set(words.trim().split(/\s+/));
const LABELS = set(`hotel hotels check in out checkin checkout pick up pickup drop off time times transport transportation shuttle to from the of and for
  airport reservation reservations confirmation confirmed status date dates layover layovers trip trips flight flights arriving arrival departure departing
  duty pairing id crew profile my travel details address phone provider transit minutes planned cancelled canceled pending today tomorrow upcoming past
  view menu home help settings calendar room rooms local utc number type name notes report rest city no none
  entrada saída saida transporte aeroporto reserva reservas confirmado confirmada data horário horario pernoite pernoites voo voos chegada partida
  telefone endereço endereco quarto hoje amanhã próximas proximas detalhes`);
const TECHNICAL = set(`app root main page content container wrapper layout section header footer body title subtitle heading card cards list item items row rows
  col column columns grid flex box panel tab tabs nav navbar sidebar toolbar button btn icon label value text info detail badge chip tag tile table cell
  modal dialog drawer overlay accordion expand collapse group form field input image img logo link divider spacer active selected disabled open closed
  primary secondary dark light small medium large sm md lg xl xs left right top bottom center start end full mt mb ml mr mx my pt pb pl pr px py
  mat mdc mud ant css ng react vue ion stay stays`);
const TAGS = set(`body main div span p a ul ol li dl dt dd h1 h2 h3 h4 h5 h6 section article aside nav header footer table thead tbody tr th td caption
  button form label input select textarea option img picture figure b i strong em small br hr time address details summary iframe canvas video slot`);
const ROLES = set(`main navigation banner list listitem button tab tablist tabpanel dialog table row cell columnheader heading link img region article
  grid gridcell menu menuitem alert status form search group presentation none`);
const SKIP = set('script style noscript template svg head option iframe canvas video');
const TYPED = set('textarea select input'); // Conteúdo escolhido pela pessoa: só o nome do campo.

const aliases = new Map();
const alias = (value) => {
  if (!aliases.has(value)) aliases.set(value, `x${aliases.size + 1}`);
  return aliases.get(value);
};
const allowed = (word) => LABELS.has(word.toLowerCase()) || TECHNICAL.has(word.toLowerCase());
// stayCard_12 vira stay-card-9; qualquer parte fora das listas vira apelido.
const technical = (value) => value.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u).filter(Boolean).slice(0, 6)
  .map((part) => (/^\p{N}+$/u.test(part) ? '9' : allowed(part) ? part.toLowerCase() : alias(part))).join('-') || '?';
const word = (value) => {
  if (LABELS.has(value.toLowerCase())) return value;
  if (/^\p{N}+$/u.test(value)) return '9'.repeat(Math.min(value.length, 4));
  return /^\p{Lu}{3}$/u.test(value) ? 'XXX' : 'Xx';
};
const label = (text) => text.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT)
  .replace(/[^\p{L}\p{M}\p{N} :/().,+|·-]/gu, '?').replace(/\p{N}+|[\p{L}\p{M}]+/gu, word);

function visible(element) {
  if (element.hidden || element.getAttribute('aria-hidden') === 'true') return false;
  const style = getComputedStyle(element);
  // display: contents não tem caixa própria, mas os filhos aparecem na tela.
  if (style.display !== 'contents' && element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.contentVisibility !== 'hidden' && style.opacity !== '0';
}
function signature(element) {
  const tag = element.localName, test = element.getAttribute('data-testid'), role = element.getAttribute('role');
  return (TAGS.has(tag) ? tag : `<${technical(tag)}>`) + (element.id ? `#${technical(element.id)}` : '')
    + [...element.classList].slice(0, 5).map((name) => `.${technical(name)}`).join('')
    + (test ? `[testid=${technical(test)}]` : '') + (role ? `[role=${ROLES.has(role) ? role : '?'}]` : '');
}
const lines = [];
let size = 0, cut = false;
function write(line) {
  if (lines.length >= LINE_LIMIT || size + line.length + 1 > OUTPUT_LIMIT) { cut = true; return false; }
  lines.push(line);
  size += line.length + 1;
  return true;
}
function visit(element, depth) {
  if (SKIP.has(element.localName) || cut || !visible(element)) return;
  if (depth > DEPTH_LIMIT) { cut = true; return; }
  const typed = TYPED.has(element.localName), shadow = element.shadowRoot;
  // Com shadow root, só aparece na tela o que ele desenha e o que foi encaixado nele.
  const nodes = typed || shadow ? [] : [...element.childNodes];
  const own = nodes.filter((node) => node.nodeType === 3).map((node) => label(node.data)).filter(Boolean).slice(0, 6).join(' | ');
  if (!write(`${' '.repeat(depth)}${signature(element)}${own ? ` "${own}"` : ''}`) || typed) return;
  const children = shadow ? [...shadow.children, ...[...element.children].filter((child) => child.assignedSlot)] : [...element.children];
  const seen = new Map();
  for (const child of children) {
    if (SKIP.has(child.localName) || !visible(child)) continue;
    const kind = signature(child), count = (seen.get(kind) || 0) + 1;
    seen.set(kind, count);
    if (count <= REPEAT_LIMIT) visit(child, depth + 1);
  }
  for (const [kind, count] of seen) if (count > REPEAT_LIMIT) write(`${' '.repeat(depth + 1)}(+${count - REPEAT_LIMIT} ${kind})`);
}
const path = location.pathname.split('/').slice(0, 8).map((part) => (!part ? '' : allowed(part) ? part.toLowerCase() : '?')).join('/');
write(`Caminho: ${path}`);
if (document.body) visit(document.body, 0);
return lines.join('\n') + (cut ? '\n(cortado)' : '');
})
