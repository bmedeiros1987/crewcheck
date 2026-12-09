# Ativação: Radar de voos e notificações

Levantamento feito em 09/12/2026 sobre a `main` (53f4fce). O objetivo é que o app entregue o que já promete,
sem funcionalidades novas. Nenhuma chamada a fornecedor, envio, credencial ou deploy foi feita para escrever
este documento: tudo abaixo vem do código e dos testes sintéticos.

## 1. Radar de voos (status, portão, horários)

### O que liga só com a chave (sem flag)

Se `CIRIUM_FLEX_RADAR_ENABLED` **não** for `true`, o Radar consulta em paralelo todas as fontes abaixo que
tiverem chave no Render e fica com a melhor resposta para a ocorrência exata do voo (voo, data, origem,
destino e horário planejado da escala publicada):

| Fonte | Variável no Render | Observação |
| --- | --- | --- |
| AeroDataBox (RapidAPI) | `AERODATABOX_API_KEY` | opcional: `AERODATABOX_RAPIDAPI_HOST`, `AERODATABOX_URL_TEMPLATE` |
| AviationStack | `AVIATIONSTACK_API_KEY` ou `AVIATIONSTACK_ACCESS_KEY` | o nome `ACCESS_KEY` passou a valer nesta mudança |
| AirLabs | `AIRLABS_API_KEY` | |
| Endpoint próprio | `CREWCHECK_FLIGHT_STATUS_URL` | URL com `{flight}`, `{flight_icao}`, `{origin}`, `{destination}` |

Basta uma delas para o Radar funcionar. Sem nenhuma, o app mostra "Radar aguardando fonte operacional".

### Fontes pagas com orçamento (desligadas por padrão)

- **Cirium Flex:** `CIRIUM_FLEX_RADAR_ENABLED=true`, `CIRIUM_APP_ID` e `CIRIUM_APP_KEY` (ou os nomes antigos
  `FLIGHTSTATS_APP_ID`/`FLIGHTSTATS_APP_KEY`), `CIRIUM_FLEX_COST_PER_CALL_USD` (custo real por chamada do seu
  plano) e `RADAR_PAID_MONTHLY_BUDGET_USD` (máximo 10). Sem o custo por chamada, nenhuma chamada sai.
  **Atenção:** com a Flex ligada, o Radar passa a usar só a Flex (e o FlightAware, se permitido); as fontes da
  tabela acima deixam de ser consultadas.
- **FlightAware:** só como reserva da Flex, com `RADAR_FLIGHTAWARE_FALLBACK_ENABLED=true`,
  `FLIGHTAWARE_AEROAPI_KEY` e `FLIGHTAWARE_COST_PER_CALL_USD`. O plano AeroAPI precisa permitir uso por
  usuários finais (Standard).

### Nomes do modelo antigo que o código atual NÃO lê

Se o Render foi configurado a partir do modelo antigo ("CrewCheck Premium · MySQL/Aiven"), estas variáveis
não têm efeito nenhum hoje e precisam ser renomeadas ou removidas:

| Nome antigo | O que fazer |
| --- | --- |
| `AVIATIONSTACK_ACCESS_KEY` | agora funciona (alias); nada a fazer |
| `FLIGHTSTATS_APP_ID` / `FLIGHTSTATS_APP_KEY` | agora funcionam como credencial da Flex; ainda exigem a flag e o custo acima |
| `FLIGHT_STATUS_ENDPOINT` | renomear para `CREWCHECK_FLIGHT_STATUS_URL` e conferir os marcadores `{flight}` etc. |
| `FLIGHTSTATS_BASE_URL`, `FLIGHTSTATS_*_MS`, `FLIGHTSTATS_NUM_HOURS` | sem efeito |
| `AVIATIONSTACK_BASE_URL`, `AVIATIONSTACK_*_MS` | sem efeito |
| `OFFICIAL_AIRPORT_BOARD_*`, `BSB_AERO_*`, `AIRPORT_BOARD_CACHE_TTL_MS` | sem efeito: os painéis oficiais de aeroporto não existem mais no código |
| `AMADEUS_*` | sem efeito: não há integração Amadeus no código |

### O que esta mudança passou a mostrar

- **Esteira de bagagem:** todas as fontes já devolviam esse dado na mesma chamada, mas o servidor o descartava.
  Agora ele aparece no cartão do próximo voo e no cartão de voo da escala como "informada por {fonte} · a
  confirmar", só para a ocorrência exata do voo e só enquanto a resposta for recente (30 min). Nunca preenche
  o portão de embarque, não vai para o relógio e não gera alerta.
- **Posição da aeronave (box/remota):** quando a fonte manda uma posição no lugar do portão, o app continuava
  recusando-a como portão (correto), mas escondia o valor. Agora mostra "Posição da aeronave: POS 21 · não é
  portão de embarque", com as mesmas regras da esteira.
- **Nenhuma fonte devolve localização ao vivo da aeronave** nas chamadas atuais; mapa de posição em voo seria
  funcionalidade nova e não foi feito.

### Como conferir em produção

O painel administrativo de confiabilidade e `/api/radar-health` (somente admin) mostram quais fontes estão
configuradas e como responderam por último. O item "Radar de voos" do painel só fica "Configurado" quando
existe uma das chaves da tabela acima. Antes desta mudança ele ignorava a AeroDataBox e o endpoint próprio, e
contava chaves que sozinhas não ligam nada (FlightAware sem permissão, OAG sem integração). Depois de ajustar o Render e reiniciar o serviço, abra o Radar de
um voo da escala publicada de hoje ou amanhã.

## 2. Notificações

| Canal | Situação real | O que falta para funcionar |
| --- | --- | --- |
| Telegram (despertador, avisos da fila do servidor) | Implementado e ativo; a fila roda a cada 30 s | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_PUBLIC_BASE_URL` no Render e o usuário vincular a conta ao bot. Saúde: `/api/notifications/runtime-health` |
| Alarmes locais no Android | Implementado (AlarmManager do aparelho) | Permissão de notificação no aparelho. Não é push remoto: só dispara o que foi agendado no próprio celular |
| Web Push (PWA, navegador) | Implementado e desligado | As 6 variáveis abaixo **e** uma campanha de BIDS cadastrada (ver abaixo) |
| Aviso de troca de portão | Componente isolado, desligado no código (`CREWCHECK_GATE_HOST_ENABLED = false`) | Não liga por configuração: falta construir a consulta periódica do Radar para quem consentir. Isso gera custo recorrente de API e precisa de decisão |
| Briefing antes da apresentação (Telegram) | Implementado, tela em Menu → Concierge Telegram, desligado no código (`TELEGRAM_OPERATIONAL_BRIEFING_ENABLED = false` em `server/concierge/telegram-briefing.mjs`) | Não liga por variável de ambiente. A tela já responde "ainda não disponíveis". Ligar exige trocar a constante numa mudança revisada, conforme a lista de checagem em `docs/telegram-operational-briefing-off.md` (testes com MySQL real, revisão independente e autorização de envio) |
| Push nativo no Android (Firebase) | Não existe | Funcionalidade nova; precisa de decisão |

### Web Push: como gerar as variáveis

Gere as chaves no seu computador, nunca em chat ou repositório:

```bash
npx web-push generate-vapid-keys
```

```bash
openssl rand -hex 32
```

- `WEB_PUSH_ENABLED=true`
- `WEB_PUSH_ORIGIN`: a origem HTTPS do app, sem caminho (por exemplo `https://crewcheck.online`)
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`: as duas chaves do primeiro comando
- `VAPID_SUBJECT`: `mailto:` de um endereço de contato seu, ou uma URL `https://`
- `WEB_PUSH_ENCRYPTION_KEY`: os 64 caracteres do segundo comando

Se qualquer valor for inválido, o Web Push continua desligado em silêncio.

**Limite importante:** o único envio implementado no Web Push é o alerta de BIDS, e `CURRENT_BIDS_ALERT_CAMPAIGN`
está `null` em `server/v139/bidsAlertPreferences.mjs`. Enquanto não houver uma campanha com comunicado oficial
verificado, fuso, competência e datas de abertura e fechamento, nada é enviado, mesmo com as variáveis certas.

## 3. Decisões que ficam com o dono do produto

1. Quais fontes de voo estão contratadas e com chave no Render.
2. Ligar ou não a Cirium Flex (substitui as fontes gratuitas/baratas e tem custo por chamada).
3. Construir o aviso automático de troca de portão (consulta periódica, custo recorrente).
4. Construir push nativo no Android (Firebase).
5. Cadastrar a campanha de BIDS com as datas oficiais, para o Web Push ter o que enviar.
6. Liberar o briefing antes da apresentação pelo Telegram (troca de constante no código, depois da revisão descrita acima).
