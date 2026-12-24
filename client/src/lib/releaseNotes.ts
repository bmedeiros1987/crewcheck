/** Novidades de cada publicação, da mais recente para a mais antiga.
 *  `items` é o texto do usuário: simples e sem termos técnicos. `technical` só aparece para o admin.
 *  Ao publicar, acrescente a nova entrega no início: a janela abre uma vez para quem já viu a anterior. */
export type ReleaseNote = { id: string; date: string; title: string; items: string[]; technical: string[] };

export const releaseNotes: ReleaseNote[] = [
  {
    id: '2026-12-25-financeiro', date: '25/12/2026', title: 'Início mais claro, salário e 13º sozinhos',
    items: [
      'Início: apresentação em destaque, decolagem, pouso e limite da jornada logo na primeira tela.',
      'Saída Inteligente: "Saia às…" já no início. Fora de base, o horário considera o voo para assumir.',
      'Salário: mostra o total estimado já com o descanso remunerado (DSR), sem precisar preencher nada.',
      'Valores de dezembro: tarifas, pisos e diárias atualizados com o INPC de 4,89%.',
      '13º: aparece pronto, com as duas parcelas. Mude só o salário ou os meses, se precisar.',
      'Jornada: o limite mostra como foi calculado e a etiqueta "Provisório" enquanto a tripulação não for confirmada.',
      'Escala: a primeira importada do mês é a publicada. As seguintes são a executada.',
      'Importação: nova animação de voo no lugar do avião girando.',
    ],
    technical: [
      'Incorpora a #1422 (jornada e margem na tela inicial).',
      'Saída com voo: decolagem − 60 min no aeroporto − deslocamento estimado; a tela inicial não faz consultas pagas.',
      'client/src/lib/actIndexation.ts concentra os reajustes: um novo INPC é uma linha e corrige KM, reserva, sobreaviso, pisos e diária nacional.',
      'INPC de 12 meses até nov/2026: 4,89% (IBGE, tabela 1736), aplicado integralmente conforme CCT 2.2.2, 2.3, 2.4.1, 3.2.7 e 3.2.8.',
      'A estimativa (DSR 8/22 ou 9/21, piso como salário-base quando não informado, INSS/IRRF de 2026) fica separada da composição conferida por holerite.',
      'A publicada passa a ser guardada por mês (até 6 meses por conta neste aparelho).',
    ],
  },
  {
    id: '2026-12-24-simbolos', date: '24/12/2026', title: 'Telas mais limpas e com símbolos',
    items: [
      'Início: o calendário com o dia de hoje abre a escala direto em hoje.',
      'Rodapé: "Escala" mostra o dia de hoje no ícone e abre o mês completo.',
      'Voltar: o botão mostra o símbolo da tela para onde você vai.',
      'Radar: os botões não são mais cortados, e "Acompanhados" ficou mais espaçado.',
      'Personalizar: Salvar e Cancelar lado a lado, com Restaurar padrão embaixo.',
      'Menos textos e explicações nas telas principais.',
    ],
    technical: [
      'O corte no hover vinha de overflow:hidden em .cz-tool-actions somado a translateY(-1px).',
      'Abrir em hoje ou pelo rodapé não altera a preferência de visualização salva.',
      'scripts/ui-symbols roda por último na preparação e falha se Brand ou BottomNav mudarem.',
    ],
  },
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
