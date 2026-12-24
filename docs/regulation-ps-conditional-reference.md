# PS na comparação diária da tela Regulamentação

## Diagnóstico

A Home e o menu entregam a jornada selecionada, os horários e a atividade de cada trecho à tela. No caso reproduzido, o código PS chegou intacto. O perfil de função e ACT (`LegalProfileSummary`) não fornece evidência de operador ou regime aplicável àquela jornada. Prefixo de voo, equipamento e nome de ACT inferido não suprem essa lacuna.

Antes, selecionar apenas composição simples fazia a tela incluir todos os PS na contagem da B.1. Abrir a simulação manual também preenchia uma referência mesmo sem essa escolha. A tela agora preserva a previsão em separado e aguarda uma escolha explícita nos dois caminhos.

Uma cópia da partida no campo de apresentação do trecho não comprova apresentação publicada. Se houver uma apresentação publicada distinta para a primeira jornada do dia, a tela a preserva. Sem ela, é preciso informar data e hora para simular. Os códigos importados `EXTRA` e `PASSE` também precisam de classificação válida na escala. A coincidência com o nome de uma opção do formulário não comprova uma escolha do usuário.

## Uso e limites

- Em **Ajustar dados**, identifique a finalidade de cada PS. Passe livre pessoal impede a comparação da sequência. Uma atividade sem classificação válida exige verificar a escala. O cenário não transforma um PS publicado em voo operado.
- **Simular B.1 simples** seleciona a hipótese de tripulação simples e apresentação na hora aclimatada do fuso indicado. A tela mostra a quantidade de etapas antes da escolha. Com um único extra, a hipótese usa uma etapa exclusivamente para ilustrar a tabela. Em sequências mistas, o usuário escolhe comparar apenas OP ou incluir os extras. Nunca se consulta a tabela com zero etapas.
- O equipamento é informativo. Nem a seleção de um modelo nem sua ausência define a composição. Uma atividade final em PS não gera prazo de corte nem estimativa de liberação por pós-voo de uma etapa operada.
- **Simulação manual** parte da escala original. Em **Confirmar dados do limite**, confirme a finalidade dos trechos PS e informe uma referência revisada do operador, com apresentação, etapas, fuso, composição e aclimatação. A comparação depende de revisão e a margem exige também a previsão e as tarefas, inclusive zero. A tela não verifica os documentos do operador.
- A liberação publicada continua visível mesmo sem apresentação. O fuso UTC-03:00 é uma convenção da escala, ajustável na simulação. O atraso move a previsão e preserva o limite. Trocar de programação ou sessão descarta a hipótese.

## Fontes públicas

A [Lei 13.475/2017, arts. 4º, 34 e 35](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13475.htm) distingue deslocamento a serviço sem função a bordo, jornada e limites de horas de voo. O [RBAC 117, Emenda 01](https://www.anac.gov.br/assuntos/legislacao/legislacao-1/rbha-e-rbac/rbac/rbac-117), seções 117.3(af), A117.13(d) e B117.27(b)(3), trata do extra a serviço. A regra específica de posicionamento do Apêndice E fica fora desta comparação.

B117.7 usa a hora aclimatada e o número de etapas a voar. A primeira coluna da B.1 abrange uma ou duas etapas. A tabela não estabelece equivalência automática entre um PS e uma etapa voada. A nota da tabela e o art. 19, § 4º, da lei tratam do instrumento coletivo para jornada superior a 12 horas com tripulação simples. Nenhum ACT, manual do operador ou SGRF foi validado aqui. O resultado é uma simulação sem autorização operacional.

## Reprodução offline

Com a aplicação preparada e compilada localmente, execute `node scripts/regression-regulation-positioning-home-browser.mjs` com Playwright e Chromium disponíveis. O teste intercepta as requisições e abre `/app` pela Home e pelo menu. O caso fictício usa apresentação às 06:10, trecho das 07:30 às 09:00 e liberação publicada às 09:45 (UTC-03:00).

| Cenário fictício | Previsão | Corte na hipótese | Fim na hipótese |
| --- | --- | --- | --- |
| PS sem finalidade ou passe livre | 09:45 | Não aplicável | Não confirmado |
| Atividade desconhecida | 09:45 | A confirmar | Não confirmado |
| OP sem hipótese | 09:45 | — | Não confirmado |
| Extra a serviço com hipótese de uma etapa | 09:45 | Não aplicável | 17:10 |
| OP seguido de extra com hipótese de uma ou duas etapas | 09:45 | Não aplicável | 17:10 |
| OP com hipótese simples, pós-voo de 30 min e tarefas zero | 09:45 | 16:40 | 17:10 |

O caso noturno usa apresentação às 21h10 em 20/10/2032, partida às 22h30 e chegada às 00h10 de 21/10. Com fuso UTC−03:00, a liberação publicada às 00h45 passa a uma previsão de 01h00 após 15 minutos de atraso. A hipótese B.1 selecionada permanece às 06h10 de 21/10, com corte às 05h40 apenas para OP. Se a fonte da liberação de PS for desconhecida, a previsão e a margem ficam pendentes até a edição manual. O teste repete os casos em navegadores configurados para São Paulo e Tóquio.

O teste de domínio `node scripts/regression-regulation-automatic-scenario.mjs` cobre também sequências mistas, virada de faixa na tabela, apresentação ausente, alterações de fuso e independência entre previsão e referência.
