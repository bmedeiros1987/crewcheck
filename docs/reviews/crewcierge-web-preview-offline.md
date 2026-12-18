# CrewCierge · Prévia web e navegação por texto

Base local `da781965` sobre [#1404](https://github.com/bmedeiros1987/crewcheck/pull/1404). A candidata mantém o código isolado do CrewCierge e seus testes. A integração com a página compartilhada segue em um patch separado, aplicado e validado apenas em cópia descartável. O patch completo para a base inclui as duas partes.

## O que foi reproduzido

| Entrada com dados sintéticos | Em `da781965` | Com a integração local |
| --- | --- | --- |
| Web em `/app?view=concierge`, painel **Escala no bot** | A escala encerrada em 14/02/2001 aparecia como “Sincronizada” | “Escala antiga” com a data final |
| **Radar do próximo voo** seguido de **Planejador de Saída** | O portão da consulta anterior continuava aparecendo durante a espera | Nenhuma resposta enquanto aguarda. Apenas a resposta de saída ao concluir |
| Pergunta livre após **Rotina sugerida**, com erro HTTP 503 | A rotina continuava visível durante a espera | Nenhuma resposta enquanto aguarda. Apenas o erro ao concluir |
| Resposta com `hasRoster=false` seguida de `true` sem nova cópia | A data descartada reaparecia | “Aguardando” e depois “Não confirmada”. Falha na consulta de status mostra “Indisponível” |
| Voltar pelo cabeçalho → cockpit → Menu → Concierge | Reabria em `/proximo` sem resposta | Mesmo resultado, sem envio extra |
| Motor de texto vinculado, fora da filtragem do piloto, em **Meu pernoite** → “voltar” ou “voltar ao menu” | Pedia uma escolha sem exibir a lista | As 17 opções reaparecem. Expressões compostas, perfil sem vínculo e outros canais continuam fora da regra |

O teste da web usa Chromium em 390 × 844, com o aplicativo compilado, rede offline, sessão fictícia e respostas HTTP interceptadas. São nove consultas pela interface, incluindo programação, portão, saída, pernoite, van, regulamentação e rotina. A prova cobre o que é exibido e o texto enviado pela interface. As respostas do servidor web são simuladas.

O indicador usa dias publicados válidos e o calendário de Brasília. Uma gravação de preferências recente não torna atual uma escala encerrada. Uma cópia com registro de um dia anterior pede verificação, mesmo quando cobre hoje. Data de gravação ausente, inválida ou futura impede confirmação. A data de hoje e uma gravação no mesmo dia permitem apenas indicar que existe uma cópia. Nenhum desses sinais comprova a revisão ativa.

## Integração em Home

A árvore da base não tem `CODEOWNERS`. Entre 164 PRs abertos examinados, 27 alteravam `client/src/pages/Home.tsx`. Dois tocavam diretamente `TelegramConciergeView`. Não havia thread inline de revisão nos dois PRs. A integração exige conciliar o estado da conversa e a confirmação da sincronização.

* [#1203](https://github.com/bmedeiros1987/crewcheck/pull/1203) trata de sessão, respostas assíncronas e seleção offline. Em `ask`, limpar a resposta visível logo depois de aceitar a pergunta e antes da espera. Manter as proteções contra respostas de outra sessão.
* [#1328](https://github.com/bmedeiros1987/crewcheck/pull/1328) trata de `refresh`, `syncCurrent` e recibo da gravação. A apresentação recebe o status já autorizado. Manter a confirmação de gravação dessa frente. A seleção da escala operacional continua com a frente [#1337](https://github.com/bmedeiros1987/crewcheck/pull/1337).
* Importar `conciergeRosterPreview` de `client/src/components/concierge/rosterPreview.ts`, passar o resultado ao cartão **Escala no bot** e descartar a cópia local da conversa quando o retorno de `ask` deixa de indicar escala. A preparação de `scripts/p1-concierge-poi/apply.mjs` continuou limpando o resultado de locais em `setBusy('ask')`.

A validação não incluiu uma combinação desses PRs, nem alterou módulos de escala, recibo, vinculação ou mensageria.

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

Para reproduzir, usar Node 24, Playwright e Chromium disponíveis localmente. Aplicar o patch completo em cópia limpa da base e usar apenas fontes de código e fixtures sintéticas. O pacote de evidências contém a preparação isolada sem o manual, a comparação antes/depois e a sondagem do piloto. Na árvore descartável já preparada, executar os testes abaixo.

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

Passaram a compilação Vite, o TypeScript, os três testes do indicador e o fluxo no navegador com três verificações internas. Passaram ainda 177 casos de navegação do Telegram, 43 de fatos da jornada, 52 de saída e 25 de conversa. O teste com `processTelegramUpdate` percorreu status, portão, saída, pernoite, regulamentação, rotina, Voltar e Reiniciar com transporte simulado.
