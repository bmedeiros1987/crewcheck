# CrewCierge · Prévia web e navegação por texto

A base é [#1404](https://github.com/bmedeiros1987/crewcheck/pull/1404), em `1bf2b302`. A revisão reutiliza `da781965` e `83f09098` e liga o indicador e a limpeza de resposta à tela real. A alteração de `Home.tsx` fica nos imports e em `TelegramConciergeView`. Nenhum PR paralelo foi incorporado à branch.

## O que foi reproduzido

| Entrada com dados sintéticos | Em `da781965` | Na candidata |
| --- | --- | --- |
| Web em `/app?view=concierge`, painel **Escala no bot** | A escala encerrada em 14/02/2001 aparecia como “Sincronizada” | “Escala antiga” com a data final |
| **Radar do próximo voo** seguido de **Planejador de Saída** | O portão da consulta anterior continuava aparecendo durante a espera | Nenhuma resposta enquanto aguarda. Apenas a resposta de saída ao concluir |
| Pergunta livre após **Rotina sugerida**, com erro HTTP 503 | A rotina continuava visível durante a espera | Nenhuma resposta enquanto aguarda. Apenas o erro ao concluir |
| Resposta com `hasRoster=false` seguida de `true` sem nova cópia | A data descartada reaparecia | “Aguardando” e depois “Não confirmada”. Falha na consulta de status mostra “Indisponível” |
| Voltar pelo cabeçalho → cockpit → Menu → Concierge | Reabria em `/proximo` sem resposta | A resposta tardia de METAR da tela anterior também não reaparece nem altera o vínculo ou a escala |
| Motor de texto vinculado, fora da filtragem do piloto, em **Meu pernoite** → “voltar” ou “voltar ao menu” | Pedia uma escolha sem exibir a lista | As 17 opções reaparecem. Expressões compostas, perfil sem vínculo e outros canais continuam fora da regra |

O teste da web usa Chromium em 390 × 844, com o aplicativo compilado, rede offline, sessão fictícia e respostas HTTP interceptadas. São dez consultas pela interface, incluindo programação, portão, saída, pernoite, van, regulamentação, rotina e METAR. O navegador informa conexão à aplicação para exercitar a consulta remota, mantendo o transporte externo bloqueado. A prova cobre o que é exibido e o texto enviado pela interface. As respostas do servidor web são simuladas.

O indicador usa dias publicados válidos e o calendário de Brasília. Uma gravação de preferências recente não torna atual uma escala encerrada. Uma cópia com registro de um dia anterior pede verificação, mesmo quando cobre hoje. Data de gravação ausente, inválida ou futura impede confirmação. A data de hoje e uma gravação no mesmo dia permitem apenas indicar que existe uma cópia. Nenhum desses sinais comprova a revisão ativa.

## Integração em Home

A árvore da base não tem `CODEOWNERS`. Entre 164 PRs abertos examinados, 27 alteravam `client/src/pages/Home.tsx`. Dois tocavam diretamente `TelegramConciergeView`. Não havia thread inline de revisão nos dois PRs. Os dois são de `bmedeiros1987`, sem revisor designado. A integração exige conciliar o estado da conversa e a confirmação da sincronização.

* [#1203](https://github.com/bmedeiros1987/crewcheck/pull/1203) trata de sessão, respostas assíncronas e seleção offline. Em `ask`, limpar a resposta visível logo depois de aceitar a pergunta e antes da espera. Manter as proteções contra respostas de outra sessão.
* [#1328](https://github.com/bmedeiros1987/crewcheck/pull/1328) trata de `refresh`, `syncCurrent` e recibo da gravação. A apresentação recebe o status já autorizado. Manter a confirmação de gravação dessa frente. A seleção da escala operacional continua com a frente [#1337](https://github.com/bmedeiros1987/crewcheck/pull/1337).
* O cartão **Escala no bot** usa `conciergeRosterPreview`. O redutor descarta a cópia no mesmo passo em que o estado perde a indicação de escala. Uma atualização posterior só com o indicador de presença não restaura a cópia. A preparação de `scripts/p1-concierge-poi/apply.mjs` continuou limpando o resultado de locais em `setBusy('ask')`.

### Compatibilidade verificada

O patch anterior conflitaria com `ask` do #1203. Ao manter a limpeza da cópia no redutor, a nova revisão preserva o bloco protegido por `current()`. Comparando a base e a candidata com as mesmas três vias em `Home.tsx`, o #1328 (`bdd9d25d`) tem zero sobreposição textual em ambas. O #1203 (`661d2731`) tem uma em ambas, no cabeçalho anterior à candidata.

Em uma cópia de teste, preservei `EscalaContactButton`, `ConciergeChannels` e a condição online de `ConciergeFinancialPreview`. Ao acrescentar o #1328 ao resultado, as cinco sobreposições entre essas frentes foram iguais com e sem a candidata. Na cópia de teste combinei o estado de locais e o de gravação, os predicados de sessão e de recibo antes da apresentação, a chamada explícita de `refresh()` e o bloqueio de ações offline. Incluí os leitores locais do #1203 e a persistência e os testes do #1328. Essa prova é restrita aos caminhos em questão.

Na composição descartável passaram Vite, TypeScript, as dez consultas pelo navegador e 27 verificações sintéticas de recibo. Com o navegador sinalizando que estava offline e sem seleção válida, a próxima programação apareceu como indisponível. As três ações de vínculo e transferência ficaram desativadas e não houve chamada à API do Telegram. As decisões de composição continuam pendentes nas branches de origem.

O teste visual do #1328 falhou duas vezes ao localizar a fonte de um aviso que já tinha desaparecido. Em uma cópia temporária, conectei o inspetor de fontes antes de disparar a ação, mantendo as asserções. Os seis casos de 320, 390 e 1440 px nos temas claro e escuro passaram, inclusive teclado, contraste, presença de região de anúncio acessível, manutenção da escala e resposta tardia depois da troca de sessão. O script original do #1328 ainda depende desse ajuste de temporização.

## Contrato do WhatsApp

A sondagem adicional usa o caminho local `/api/infobip/whatsapp/webhook` e o teste de composição existente. SQL, autorização de teste, relógio, transporte e dados são fictícios. O contrato está em `docs/infobip-whatsapp-operational-pilot.md`.

| Cenário | Observação |
| --- | --- |
| Entrada restrita sem política, com política inválida ou com destinatário fictício recusado | HTTP 503, canal indisponível. Cada cenário recusou as 21 entradas sem armazenamento, agendamento ou transporte |
| Assinatura inválida na composição de teste | HTTP 401 antes do SQL |
| 18 entradas fora do contrato com política de teste | HTTP 200 `QUEUED` por desenho. Zero consultas adicionais de SQL, execuções do motor, respostas ou consumo de cota |
| Três categorias admitidas pela composição sintética | `menu`, `qual minha próxima jornada?` e `q hrs a van me pega no hotel?` geraram uma resposta simulada cada, em `accepted_unconfirmed` |
| Menu repetido, janela vencida ou consentimento desativado | HTTP 200 sem nova resposta. O menu repetido consome zero tentativas adicionais |
| Falha de transporte injetada | HTTP 200, uma tentativa contabilizada em `uncertain`. É um controle de falha simulada |

As 18 entradas eram `/status`, `status`, `/reiniciar`, `voltar`, `/rotina`, `/saida`, `/hoteis`, `/conformidade`, `/portao`, `3`, `7`, `8`, `9`, `16`, `inicio`, `Meu pernoite`, `rotina` e `qual meu hotel?`. Nenhum dos 17 números passa pelo filtro. O texto do menu agora explica o limite de uma tentativa por categoria e recomenda guardar a lista. O piloto continua bloqueando os atalhos de retorno. A configuração em produção, o provedor e a entrega em aparelho permanecem sem verificação.

## Regressões

Para reproduzir, usar Node 24, Playwright e Chromium disponíveis localmente. A preparação foi executada em cópia descartável sem o manual, com `CREWCHECK_MANUAL_SYNC_SKIP_APPLY=1` e somente fixtures sintéticas. Na árvore preparada com a interface compilada em `dist`, executar os testes abaixo.

```sh
node --test scripts/tests/crewcierge-roster-preview.test.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium CREWCIERGE_WEB_DIST="$PWD/dist" node --test scripts/regression-crewcierge-web-preview.mjs
node scripts/tests/telegram-navigation-reuse.test.mjs --materialized
node scripts/regression-telegram-duty-facts-handler.mjs
node scripts/regression-whatsapp-text-menu.mjs --prepared
node scripts/regression-infobip-whatsapp-operational-pilot.mjs
node scripts/regression-infobip-whatsapp-render.mjs --prepared
```

Passaram a compilação Vite, o TypeScript, os quatro testes do indicador e o fluxo no navegador com quatro verificações internas, incluindo a resposta tardia após sair e voltar. Passaram ainda 177 casos de navegação do Telegram, 43 de fatos da jornada, 52 de saída e 25 de conversa. O teste com `processTelegramUpdate` percorreu status, portão, saída, pernoite, regulamentação, rotina, Voltar e Reiniciar com transporte simulado.
