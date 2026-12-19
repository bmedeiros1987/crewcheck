# CrewCierge · retorno à prévia de Status

Registro histórico de `da781965`. A [integração da prévia web e do menu textual](crewcierge-web-preview-offline.md) resolve os dois primeiros pontos registrados ao fim desta revisão.

Candidata local sobre `1bf2b30215f74ce62538c86614ba6b8fe086d78c`, cabeça do [PR #1404](https://github.com/bmedeiros1987/crewcheck/pull/1404). A referência de `main` durante a verificação era `53f4fceef90eeeeaf99f8a8097b8829ec86d5b6d`. A alteração de produto fica em `server/concierge/telegram-menu.mjs`. O piloto privado continua desligado por padrão.

## Inventário e sobreposições

- [#1400](https://github.com/bmedeiros1987/crewcheck/pull/1400) implementou Status e Reiniciar. [#1403](https://github.com/bmedeiros1987/crewcheck/pull/1403) recupera botões antigos. #1404 restringe o piloto. Os três PRs estavam abertos, sem threads de revisão inline. Consultei também o [comentário do #1403](https://github.com/bmedeiros1987/crewcheck/pull/1403#issuecomment-7640773307). A preparação em `scripts/telegram-concierge-menu/apply.mjs` liga `processTelegramUpdate` ao menu, ao leitor de programação e às respostas existentes.
- [#1191](https://github.com/bmedeiros1987/crewcheck/pull/1191) separa a escala do Radar. Reutilizei o prazo de observação do campo. A [discussão de apresentação](https://github.com/bmedeiros1987/crewcheck/pull/1123#discussion_r4315345576) deu origem ao [#1127](https://github.com/bmedeiros1987/crewcheck/pull/1127). [#1128](https://github.com/bmedeiros1987/crewcheck/pull/1128) trabalha Saída e [#1399](https://github.com/bmedeiros1987/crewcheck/pull/1399) trabalha dúvidas de repouso em outra sequência de PRs. Mantive os dois separados. A leitura de regulamentação usa `server/concierge/duty-facts.mjs`.
- [#1203](https://github.com/bmedeiros1987/crewcheck/pull/1203) trata a experiência web offline. [#909](https://github.com/bmedeiros1987/crewcheck/pull/909) e [#910](https://github.com/bmedeiros1987/crewcheck/pull/910) tratam o briefing. A prévia web de comandos fica em `TelegramConciergeView`, dentro de `client/src/pages/Home.tsx`.
- [#1237](https://github.com/bmedeiros1987/crewcheck/pull/1237) e [#1248](https://github.com/bmedeiros1987/crewcheck/pull/1248) integram o menu textual do WhatsApp. [#1240](https://github.com/bmedeiros1987/crewcheck/pull/1240) e [#1242](https://github.com/bmedeiros1987/crewcheck/pull/1242) preparam o piloto limitado. A [thread sobre buscas perto do hotel](https://github.com/bmedeiros1987/crewcheck/pull/1237#discussion_r4367982088) continua independente. As discussões [#690](https://github.com/bmedeiros1987/crewcheck/issues/690#issuecomment-5718473113) e [#307](https://github.com/bmedeiros1987/crewcheck/issues/307#issuecomment-5241484439) orientaram a separação dos testes do motor, do canal e da entrega.

## Reprodução e mudança

Antes da correção, sete percursos a partir de Status não ofereciam Voltar ou abriam outra categoria. Em Regulamentação, voltar duas vezes depois de Fundamento terminava no menu de regulamentação. O teste preparado desse fluxo também falhava antes das asserções com `ReferenceError: process is not defined`. A simulação agora fornece um ambiente vazio na máquina virtual e usa apenas uma identidade fictícia durante o cenário de Status.

O menu conserva a origem da consulta no controle temporário do próprio chat. Voltar relê os dados, mantém o texto dos resultados e encerra uma pergunta de voo pendente. Em Fundamento, o primeiro toque ainda volta ao resumo. Reiniciar retorna à ajuda e não apaga vínculo, preferências ou escala. Um atalho expirado pode recuperar a origem se a mensagem ainda trouxer o teclado de Status. Sem esse teclado, permanece a navegação padrão. O teclado nunca concede acesso.

Uma cópia salva antes do dia atual em Brasília recebe data e aviso de possível desatualização. Uma gravação de preferências pode alterar a data da cópia. Ela não comprova sincronização. Se só houver datas passadas, o painel sinaliza escala antiga. Se a leitura falhar, a prévia informa indisponibilidade. O portão da escala permanece provisório. A prévia omite o terminal quando ele pode ter sido sobrescrito pelo Radar. A evidência vencida não fornece portão ao vivo.

## Cobertura offline

| Caminho | Resultado com dados fictícios |
| --- | --- |
| Telegram privado simulado | `/status` e botão Status. Testes de 24 h e 3 h em folga, férias, sobreaviso, ausência de escala, revogação, troca de titular, botão expirado e falha na atualização. |
| Portão | A pergunta aceita Voltar e Reiniciar. A observação de 31 minutos foi recusada. Na volta de Regulamentação o portão da escala mudou de 42 para 23 e apareceu a data da cópia antiga. |
| Saída e rotina | Sem localização, o fluxo pediu a referência para o cálculo. Rotina trouxe uma sugestão ligada à programação. Ambos voltaram a Status. Nenhum serviço de rota foi acionado. |
| Pernoite e pick-up | Histórico e destino Hotéis foram preservados. A pergunta sobre a van e a prévia indicaram falta de confirmação. |
| Regulamentação | A medição de 6h40 ficou separada do limite e da conformidade indeterminados. Fundamento → Voltar → resumo → Voltar → Status. |
| Web | Chromium 390 × 844 em `/app?view=concierge`. Seis atalhos e três perguntas livres enviaram os textos esperados para `/api/telegram/concierge/ask` interceptado, incluindo um erro 503. Voltar abriu o cockpit. Menu → Concierge reabriu `/proximo` sem resposta anterior. |
| WhatsApp | HTTP local do piloto com assinatura e transporte simulados. Menu, próxima jornada e van foram processados. Outras 18 entradas tiveram HTTP 200 com zero respostas, inclusive `/status`, `/reiniciar`, Voltar e cinco atalhos numéricos. As 16 verificações diretas do motor ignoram o filtro de entrada. |

## Testes e dependências

Em Node 24.22.3, `node scripts/tests/telegram-navigation-reuse.test.mjs` passou em 177/177 e inclui `scripts/test-telegram-status-panel.mjs`. A mesma suíte com `--materialized` passou em 177/177 após preparação em cópia descartável, sem sincronização do manual. São os mesmos cenários em duas etapas. Também passaram 43 medições de jornada, 52 cenários de saída e 25 de conversa. As regressões de menu, leitor factual, portão, pernoite, pergunta operacional, menu textual, piloto e entrada HTTP do WhatsApp foram exercitadas separadamente.

1. **Tela compartilhada** — no teste estrito, durante a transição de `/radar` para `/saida`, ainda aparece a resposta anterior de portão. O indicador apresenta uma escala de 2001 como “Sincronizada”, sem aviso de antiguidade. A tela não tem Reiniciar próprio. Corrigir no componente compartilhado depende de coordenação com seu responsável. O retorno visual não comprova limpeza de contexto no servidor.
2. **WhatsApp** — alinhar as 17 opções anunciadas ao conjunto realmente aceito pelo piloto restrito. O retorno HTTP e as respostas do motor isolado não comprovam entrega ou resposta no aparelho. Nenhuma permissão foi ampliada.
3. **Fontes e validação** — a prévia relê a cópia disponível. A confirmação da escala ativa, o horário real da van, o trânsito, a interpretação normativa, a tradução dos botões no aparelho e a entrega externa ficaram fora da simulação. A preparação parcial e o build local da interface não equivalem à CI de distribuição.

Sem alterações em módulos compartilhados, outros times, credenciais, configuração de canais, implantação ou produção. Nenhum envio externo.
