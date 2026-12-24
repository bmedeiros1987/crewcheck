/** Novidades de cada publicação, da mais recente para a mais antiga.
 *  `items` é o texto do usuário: simples e sem termos técnicos. `technical` só aparece para o admin.
 *  Ao publicar, acrescente a nova entrega no início: a janela abre uma vez para quem já viu a anterior. */
export type ReleaseNote = { id: string; date: string; title: string; items: string[]; technical: string[] };

export const releaseNotes: ReleaseNote[] = [
  {
    id: '2026-12-24-radar-diarias', date: '24/12/2026', title: 'Radar, diárias e avisos mais claros',
    items: [
      'Radar: o portão informado aparece direto no cartão. Toque no ícone de informação para lembrar que ele pode mudar.',
      'Diárias: o valor na tela inicial considera o ciclo de pagamento certo, inclusive perto das férias.',
      'Diárias: pernoite sem horário na escala fica como pendente, em vez de mostrar um valor que pode estar errado.',
      'Extrato: as datas de cada diária estão mais fáceis de entender.',
      'Madrugadas: o alerta separa jornadas seguidas de noites seguidas.',
      'Lembretes: os avisos param quando você sai ou troca de conta.',
      'Novidades: esta janela mostra o que mudou depois de cada atualização.',
    ],
    technical: [
      '#1395: portão reportado no cartão do Radar, sem mudar autorização, cache ou disparo de avisos.',
      '#1374, #1356 e #1360: fontes do ciclo no FlightDeck, intervalo sem evidência fica pendente e rótulos de data.',
      '#1378: texto e evidência do alerta noturno; critérios do motor e janela de 168h inalterados.',
      '#1353: lembretes do navegador vinculados à sessão que os agendou.',
      '#1343: aria-current no menu inferior.',
    ],
  },
  {
    id: '2026-12-24-login-home', date: '24/12/2026', title: 'Login, tela inicial e tripulação',
    items: [
      'Login: com internet lenta, o app não volta mais sozinho para uma conta de que você já saiu.',
      'Tela inicial: a escala ativa vem sempre primeiro, sem se misturar com voos antigos.',
      'CrewTopia: nomes da tripulação que ocupam mais de uma linha são lidos corretamente.',
    ],
    technical: [
      'PR #1427, que reúne #1424, #1329, #1337 e #1371.',
      '#1371: cálculo de INSS e IRRF do 13º de 2026, ainda sem ligação com a interface.',
    ],
  },
  {
    id: '2026-12-22-base', date: '24/12/2026', title: 'Melhorias acumuladas desde novembro',
    items: [
      'Radar: portão em destaque e detalhes do voo separados.',
      'Escala: correção da data de chegada em alguns voos.',
      'Avisos de portão: ao tocar, abre o voo certo.',
      'Salário e diárias: explicações mais claras sobre o que ainda falta para calcular.',
      'Segurança: componentes internos atualizados.',
    ],
    technical: [
      '14 merges entre 0f8f89e (17/11) e 1dee6361 (22/12), parados porque o Auto-Deploy do Render estava desligado.',
      'Inclui #1385, #1391, #1390, #1393, #1366, #1373 e as correções de dependências #1384, #1389, #1411 e #1421.',
    ],
  },
];

export const RELEASE_NOTES_SEEN_KEY = 'crewcheck:release-notes:seen:v1';

/** `returning` indica que este navegador já abriu o app antes de a janela existir: ele vê a lista toda uma vez.
 *  Quem abre pela primeira vez não tem um "antes" para comparar, então nada é anunciado. */
export function unseenReleaseNotes(seen: string | null, returning = false, notes: ReleaseNote[] = releaseNotes): ReleaseNote[] {
  if (!seen) return returning ? notes : [];
  const index = notes.findIndex(note => note.id === seen);
  return index < 0 ? notes.slice(0, 1) : notes.slice(0, index);
}
