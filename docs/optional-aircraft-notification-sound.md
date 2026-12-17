# Sons dos avisos no CrewCheck

## Como testar

Em **Notificações → Este aparelho → Som dos avisos no app**, mantenha o Pulse ativo para avisos em primeiro plano. O padrão continua sendo **Sem som adicional**. A preferência é local ao navegador. Escolher uma opção não reproduz áudio. **Ouvir prévia** toca um exemplo e o mesmo botão permite parar. Também é possível manter o interfone A320 ou escolher um dos oito clipes para todos os avisos.

No modo **CrewCheck por tipo de aviso**, a primeira regra aplicável determina o som. A prévia desse modo usa Atualização.

| Regra do Pulse | Som |
| --- | --- |
| Prioridade crítica ou erro | Atenção |
| Sucesso | Confirmação |
| Portão | Portão |
| Trânsito | Saída |
| Escala | Atualização |
| Meteorologia, regulamentação ou despertar | Atenção |
| Outros avisos com tom de atenção | Atenção |
| Demais avisos | Atualização |

Assinatura e os dois finais de Aurora (Acorde e Resposta) ficam disponíveis para seleção individual. Em **Sons do CrewCheck**, as oito prévias e as cinco faixas podem ser ouvidas mesmo com o som adicional desligado. As faixas longas permitem pausar, continuar, avançar e parar. Rota, Despertar, Aurora, Horizonte e Chamada só tocam por ação do usuário. A opção de baixar Chamada permite configurar o toque de um contato no celular, se o número for estável. Nenhuma prévia agenda alarmes ou faz ligações.

## Limites de reprodução

O som automático exige uma página visível e em foco, uma preferência válida e um aviso aceito pelo Pulse. Há oito segundos de intervalo mínimo entre avisos e cinco minutos para a mesma chave. Uma prévia toma precedência e o próximo aviso não a interrompe. Cada clipe tem limite de seis segundos. A sessão de uma faixa longa termina em até cinco minutos, inclusive com a reprodução pausada.

Sair da página, ocultá-la, perder o foco ou navegar pelo app interrompe o áudio. Sair da tela de notificações cancela a prévia. Alterar a preferência em outra aba também interrompe o som. Se o armazenamento falhar, o app não inicia um aviso sonoro. O navegador pode bloquear a reprodução. A prévia permite tentar de novo.

O catálogo não altera o transporte de push, os canais nativos, as permissões do aparelho, as chamadas ou os provedores de mensagens. Os efeitos são opcionais e não substituem os alertas operacionais. A homologação do despertador nativo está separada na PR #1409.

## Origem dos arquivos do CrewCheck

Os 13 arquivos em `client/public/assets/sounds/crewcheck/` são MP3 estéreo a 48 kHz e 160 kbps para distribuição no app. As faixas são abertas sob demanda. A assinatura de quatro notas (Mi, Si, Fá sustenido e Sol sustenido) aparece em Rota, Despertar e Chamada.

As gravações instrumentais CC0 vieram de [Meta Open Sound](https://github.com/facebookincubator/Meta-open-sound), [Versilian Community Sample Library](https://github.com/sgossner/VCSL) e [Versilian Studios Chamber Orchestra 2 Community Edition](https://versilian-studios.com/vsco-community/), de Sam Gossner e Simon Dalzell, com edição de Elan Hickler. A montagem inclui edição de tempo, afinação, dinâmica e espaço estéreo.

Aurora e Horizonte são releituras para avaliação. Acorde e Resposta derivam do encerramento do arranjo de Aurora. Não foram incluídas vozes ou amostras da ligação. Confirmar a autoria e as permissões de lançamento das composições de referência antes de distribuir as adaptações em produção.

## Interfone A320 · gravação existente

- Creator: Shamrock132; source: https://freesound.org/people/Shamrock132/sounds/245851/
- Source identifies the clip as an A320 interphone recording and notes the handset click at the end. That description is the uploader’s claim, not manufacturer authentication.
- Source license verified on 2026-10-04: CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/
- Distributed file is the unmodified HQ MP3 preview, 107,690 bytes, SHA-256 ae418dc21f3aa73ee49888601db666051a2f549fbc8394b1daef280d6761c2e6.
- No trimming, synthesis or re-encoding. Final click retained. Runtime volume is 0.35; this is not a sound-pressure calibration.
- MP3 decoded successfully, mono 44.1 kHz, encoded duration 4.571429 s (source WAV duration listed as 4.526 s), nonzero samples, no NaN/Inf. Human listening was unavailable in the implementation environment, so no listening assessment is claimed.
- Full machine-readable attribution is in client/public/assets/sounds/ATTRIBUTION.json and source/license links appear in Settings.

## Validação

Execute `node scripts/regression-notification-sound.mjs` antes e depois de `npm run prepare:v139`. Para testar o componente e o Pulse localmente com avisos fictícios, execute `node scripts/regression-notification-sound-browser.mjs` com Playwright e Chromium disponíveis. Confira também os testes do Pulse, `npm run check` e `npm run build`. Os cenários de navegador não enviam notificações reais.
