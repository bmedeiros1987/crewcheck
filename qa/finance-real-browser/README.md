# Aceite do Financeiro em navegador isolado

Esta configuração local prepara o teste. Um resultado PREPARED ONLY ou a saída 78 não aprova o aplicativo.

## Identidade

O arquivo source.json fixa a árvore de produto 01ff16ab68025f3193e0b5408396157b8e50e472 em um commit local de composição 3006d8b70cdf111d85ceda9099e448fb479939d2, filho da base 53f4fcee. A árvore é o resultado de aplicar em 3510cb10 apenas o delta de 7fe7f7bc a b790cfdf. O commit seguinte contém exclusivamente o teste e seu roteiro. Não é uma mudança nas tarifas nem uma versão instalada.

O [ensaio de referência](https://github.com/bmedeiros1987/crewcheck/actions/runs/45307410679/job/138154514869) rodou sobre b60449ae e exercitou exclusão. Este teste adapta apenas o isolamento do servidor e do navegador e o padrão de armazenamento descartável de scripts/regression-financial-ledger-mysql.mjs. Não executa exclusões. Verifica a origem persistida dos cálculos e a recomposição de previsões. O livro financeiro está desligado. Um valor previsto não é comprovante de pagamento.

## Como conferir localmente

A partir da raiz do checkout, com Node 24, Python 3, Playwright 1.62.0, Google Chrome estável com sandbox íntegro e Docker local já autorizados, use os comandos abaixo. QA_PREPARED_DEPS aponta para uma pasta node_modules existente e compatível com o lockfile desta árvore. Nenhum dos três comandos busca software ou imagem de banco. A referência da imagem está fixada no script. Sem ela, o ensaio não inicia o serviço. A configuração não aceita outro servidor, banco, navegador ou sessão de usuário.

```sh
bash qa/finance-real-browser/run-ci.sh --preflight
QA_PREPARED_DEPS=/caminho/local/node_modules bash qa/finance-real-browser/run-ci.sh --prepare-only
QA_PREPARED_DEPS=/caminho/local/node_modules bash qa/finance-real-browser/run-ci.sh --run
```

A preparação confere a árvore, verifica as dependências já presentes, aplica uma vez scripts/v139/apply.mjs, confere 20 hashes antes e depois da build, cria e lê os PDFs fictícios, compila com Vite e localiza o handler estático e o DDL. O aplicativo em teste carrega o identificador do commit de produto. A interface abre apenas em loopback. O navegador comprova Seccomp-BPF e isolamento de processos em chrome://sandbox. O Playwright bloqueia requisições fora da origem local e o Chrome bloqueia a resolução especulativa de nomes externos. O servidor testa os handlers canônicos de login e escalas com MySQL 8.4 sem porta, em tmpfs e socket privado. Só o adaptador de transporte/TLS para esse socket é substituído no processo. O TLS do produto permanece intacto. O navegador não recebe configuração de banco ou chave de sessão do servidor.

## Critérios de aceite

O navegador autentica contas fictícias com senhas efêmeras, importa PDFs pelo campo do app, pede ativação de LT e observa os dois POST de gravação da interface. Não injeta escalas, sessões nem resultados. A data local em São Paulo, o idioma, a apresentação do painel e a tarifa de teste configurada são controlados. O valor de R$ 75,00 é exclusivo do ensaio.

| Caso | Resultado exigido |
| --- | --- |
| A com agosto e setembro fictícios | O ciclo de 26/08 a 01/09 mostra R$ 150,00 no FlightDeck e em Diárias. O crédito de 03/09 é previsto. O extrato mostra R$ 318,75 em setembro, R$ 300,00 parciais em agosto e R$ 75,00 na semana de 05 a 11/08. Voltar preserva o ciclo operacional. |
| A com outro PDF em UTC | O aviso pede LT antes de ativar. Nenhuma gravação adicional nem troca de versão anterior. |
| B com setembro e sem agosto | No mesmo ciclo, R$ 75,00 é subtotal parcial. Agosto de A não completa B. Setembro mostra R$ 318,75 parciais. |
| C com um trecho fictício de 28/02 para 01/03 de 2026 | A estimativa por tempo reparte 2.673 km em 200, 669, 134 e 1.670 km. A soma deve fechar em um único trecho de R$ 301,29 estimados, sem afirmar KM pagos. |
| D sem tarifa de teste | Em junho de 2027 a previsão fica pendente no resumo e no extrato. Não mostra zero. |

Para A, B e C, o teste recarrega o extrato e volta a entrar em outro contexto, sem o armazenamento do primeiro. Exige consultas ao histórico e ao detalhe da escala e confere a identidade das respostas. A leitura SQL deve encontrar cinco escalas, uma ativa por conta. O teste distingue os registros de atividade das datas civis. Também confere os checksums do corpo retornado e do JSON relido. Se a ordem das propriedades mudar, o teste registra a divergência e falha. A aprovação exige resultado PASS na linha de saída, encerramento limpo e código zero. O diagnóstico registra identificadores de etapas e contagens sem corpos, cookies, senhas, dados de operação ou capturas.

## Limites da proposta de CI

O workflow proposto só escuta push para qa/finance-acceptance-01ff16ab no repositório público indicado. Usa um job Ubuntu padrão e checkout de leitura sem persistir credenciais. A preparação no CI baixaria dependências públicas e a imagem oficial fixada por digest. Não há segredo do repositório, envio de artefato, cache de pacotes, disparo manual, acesso a sistemas operacionais, publicação ou preview neste arquivo.

O uso remoto exige revisão prévia de todos os 61 caminhos da composição ainda local, inclusive os que extrapolam o Financeiro, da política de workflows e dos possíveis ganchos de terceiros. Não enviar o recorte por inferência desta instrução. O precedente de outro SHA não satisfaz o aceite.
