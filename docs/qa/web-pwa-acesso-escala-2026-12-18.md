# CrewCheck • Verificação de acesso e escala

18 de dezembro de 2026 · Web e PWA · base `53f4fcee` · versão indicada pela compilação `14.4.11`

O acesso e a importação passaram pelo teste integrado local com Chromium, servidor do projeto e MySQL 8.4. A equipe ainda precisa homologar os documentos oficiais, os serviços externos e o uso em aparelhos reais antes de liberar o sistema completo. Esta rodada não publicou uma versão.

## O que foi verificado

| Área | Evidência local |
|---|---|
| Cadastro | Duas solicitações simultâneas para o mesmo e-mail produziram uma resposta 200 e uma 409. Ficou um único perfil com função e credencial. Perfis preexistentes, e-mails administrativos e registros antigos, inclusive ambíguos, não puderam ser recadastrados. |
| Sessão | Uma conta de teste importou a escala em uma janela de 1280 px. Após sair, a consulta à sessão recebeu 401. A mesma conta recuperou a escala em um novo contexto de 360 px. Uma segunda conta ficou sem a escala da primeira. |
| Importação | Um PDF sintético de outubro de 2026 foi importado com o navegador em janeiro de 2027. Os leitores reconheceram o mês do documento. O servidor encontrou 31 dias e dois voos. Duas ativações do mesmo PDF deixaram um único mês ativo. |
| Jornada | A conexão de Fortaleza para Congonhas foi preservada em uma jornada com três trechos, das 20h05 às 5h20, total de 9h15. Com a coluna visual completa ou incompleta, o pernoite ficou em Congonhas e o voo de retorno continuou separado. |
| Histórico | O teste de alterações comparou uma saída às 8h com a nova saída às 8h10. O detalhe agora identifica a hora de Brasília. A leitura de uma alteração não marcou a de outra conta. Uma publicação parcial não comprovou a exclusão de voos. |
| Acesso e PWA | O formulário de cadastro permaneceu acessível em cinco tamanhos, de 360 × 480 a 1280 × 840. Um teste separado com o service worker verificou o descarte de conteúdo privado e o recebimento de PDF de uso único. |
| Disponibilidade | A consulta pública verifica se o servidor responde. A interface distingue manutenção programada, resposta válida e falha de consulta. O resultado não atesta a saúde do banco ou dos provedores. |

## Alcance dos testes

As três baterias somaram 121 execuções aprovadas, sendo 21 nos fontes, 68 no código preparado e 32 complementares. Há repetições entre etapas e fusos. A contagem não representa funções distintas do produto. Também foram executados testes de interface no Chromium, testes de orientação dos PDFs e testes integrados com o MySQL.

O servidor foi restrito a localhost. Um adaptador de teste permitiu conectar somente ao banco temporário, sem alterar os certificados nem a validação TLS de produção. As contas, os voos e os documentos usados no teste integrado eram fictícios. O banco foi descartado ao final. As chamadas externas ficaram bloqueadas. Os testes de regras de pagamento, calendário, notificações, Telegram e Asaas usaram simulações. A consulta de câmbio ficou indisponível nesse ambiente.

## Próximas verificações de liberação

1. Conferir um CrewRosterReport oficial normal e um rotacionado, em ambiente autorizado, com identificação protegida. Comparar cada trecho, apresentação, encerramento e pernoite com FlyDeck, Escala e Histórico. Repetir após uma retificação e uma troca de mês.
2. Comparar diárias, repouso, produção e salário com demonstrativos conferidos. Verificar as exportações PDF e calendário. Um valor sem comprovação deve continuar identificado como indisponível.
3. Verificar em homologação a recuperação por e-mail, Google OAuth, sincronização de calendário, Telegram, cotação, entrega de notificações e cobranças de teste no Asaas. Validar também exclusão de conta e permissões administrativas.
4. Instalar o PWA em aparelhos reais, testar reabertura sem rede, troca de conta e compartilhamento de PDF. Depois validar pacotes assinados, alertas em segundo plano e atualização em Android e iOS.
5. Revisar o carregamento da fonte Inter, que a política de segurança local bloqueou, e o aviso de tamanho dos arquivos JavaScript. O navegador usou a fonte alternativa durante o teste integrado.

O [quadro geral de auditoria](../FUNCTIONAL_AUDIT_STATUS.md) mantém as demais áreas pendentes de evidência.

## Como repetir as verificações principais

Usar uma cópia descartável do projeto. O comando de compilação executa scripts que reescrevem vários arquivos. Os testes de navegador usam Playwright com Chromium, conforme os fluxos em `.github/workflows`. A compilação precisa dos recursos de OCR verificados pelo projeto.

```sh
npm ci
npx tsc --noEmit
node scripts/regression-auth-registration.mjs
node scripts/regression-auth-session-entry.mjs
node scripts/regression-aims-civil-timezone.mjs
npm run build
npx tsc --noEmit
node tests/public-editorial.cjs
node scripts/regression-p0-legacy-identity-bridge.mjs
node scripts/regression-p0-530-nominal-day-authority.mjs
node scripts/regression-p0-580-active-body-fingerprint.mjs
node scripts/regression-aims-civil-timezone.mjs
node scripts/regression-v14-3-45-august-roster-orientation.mjs
node scripts/regression-auth-layout-browser.mjs
node scripts/regression-demo-anonymous-browser.cjs
node scripts/regression-publication-import-flow.cjs
node scripts/regression-financial-changes-browser.mjs
node scripts/regression-financial-changes-home-compiled.mjs
node scripts/regression-pwa-private-runtime-browser.mjs
```

O fluxo integrado com contas temporárias foi uma verificação separada. Os comandos acima não exigem o banco de produção nem enviam mensagens a usuários.
