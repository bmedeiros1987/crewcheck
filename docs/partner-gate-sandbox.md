# API de portões para parceiros — homologação

Webhook refeito sobre a projeção segura da #1047. Substitui a parte de webhooks da #579, que consulta
`/api/radar-flight` sem usuário: o Radar atual só responde para voo publicado na escala da conta, então ela não receberia portão.

- **Desligada por padrão:** `CREWCHECK_PARTNER_GATE_SANDBOX_ENABLED=false` (a rota responde 404 e o laço não inicia).
- **Só homologação:** chaves `ck_test_`, voos fictícios `ZZ` e portões digitados pelo parceiro. Não lê Radar, fornecedor nem escala.
- **Rotas:** `GET /api/v1/flights/{voo}/gate`, `/api/v1/webhooks`, `/api/v1/watches`, `/api/v1/webhook-deliveries`, `POST /api/v1/sandbox/gates`.

## Ligar
1. Aplicar `migrations/20261222_022_partner_gate_sandbox.sql`.
2. Definir `CREWCHECK_PARTNER_WEBHOOK_ENCRYPTION_KEY` (mínimo 32 caracteres; trocar invalida os segredos já emitidos).
3. Definir `CREWCHECK_PARTNER_GATE_SANDBOX_ENABLED=true` e publicar.
4. `node scripts/partner-gate-key.mjs create "Nome"`. Revogar: `revoke <id>`.

## Garantias
- Entrega ao menos uma vez, assinada; até 6 tentativas (30 s, 2, 5, 15 e 30 min). Portão substituído não sai atrasado.
- O IP conferido é o IP conectado; endereço privado, IP literal, outra porta e redirect são recusados.
- Um processo por vez, por `GET_LOCK` do MySQL. Chave revogada cancela o que estava pendente.

## O que falta para portão real
1. Fonte com direito de repasse por API. A licença Standard da AeroAPI (FlightAware) exclui esse uso; as demais precisam de confirmação.
2. Hora de observação do portão na fonte. Hora de recebimento não vale como prova (regra da #1047 e de `gate-behavior-rule.md`).
3. Leitor do Radar por ocorrência que não dependa da escala de um tripulante, com orçamento próprio.

## Teste
`PARTNER_GATE_TEST_DB=mysql://…/crewcheck_partner_gate_qa node scripts/regression-partner-gate-sandbox.mjs` (recusa outro banco).
