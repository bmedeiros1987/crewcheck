# Toques do despertador de homologação

Esta alteração estende o fluxo Android de teste da PR #1406. Só o pacote de aceitação identificado pelo marcador sintético usa a seleção. O canal de alertas da versão oficial e as regras de agendamento permanecem iguais.

| Ajuste do painel | Trecho | Duração |
| --- | --- | --- |
| Despertar CrewCheck | Melodia progressiva com piano, marimba e violões | 28,0 s |
| Aurora | Edição do primeiro tema de estudo | 29,5 s |
| Horizonte | Edição do segundo tema de estudo | 28,9 s |
| Padrão do Android | URI do despertador do sistema | Definida no aparelho |

Os três arquivos Ogg Vorbis estéreo a 48 kHz ficam em `android-wrapper/app/src/stayAlarmQa/res/raw`. Apenas o script Gradle temporário do fluxo `Android durable offline stay alarm` adiciona esses recursos ao APK de aceitação. As compilações comuns de debug e de produção ficam sem as faixas. Antes de gerar o artefato, o fluxo verifica se as três faixas estão sem compressão adicional no APK, compara cada uma com o original e registra os hashes SHA-256 em `receipt.json`, no campo `alarmToneSha256`.

O painel escolhe Despertar inicialmente. A seleção fica no aparelho e vale para os próximos disparos de teste, inclusive os já programados. Selecionar um som não agenda nem cancela nada. O sistema mantém o controle de volume, vibração e silêncio em cada canal. Se um recurso não estiver acessível ao criar o canal, o app solicita o som padrão do despertador. Um canal já configurado conserva o som escolhido pelo sistema ou pelo usuário.

## Teste em aparelho

1. Use o APK de aceitação isolado com o marcador de teste e a tela nativa. Verifique as permissões de notificações e de alarmes exatos nas configurações do Android.
2. Selecione a conta fictícia A. Use **Escolher toque do despertador** e confira o texto do canal.
3. Informe 1 minuto, toque em **Programar / editar teste** e em **Confirmar teste**. Bloqueie a tela e confira o disparo offline.
4. Repita para cada canal e confira que mudar a escolha não altera o horário. Teste também o cancelamento e um canal silenciado pelo usuário.
5. Para a regressão automatizada, execute `node --test scripts/regression-stay-alarm-durable-offline.mjs` e as verificações Android do projeto.

O canal de notificação com uso de alarme não garante repetição ou reprodução integral da faixa. A duração efetiva depende do Android e das configurações do aparelho. O teste não inicia ligações nem deve ser usado como único alarme de uma apresentação real.

## Origem dos sons

Despertar desenvolve a frase de quatro notas do CrewCheck. Aurora e Horizonte são releituras de referências musicais de espera para avaliação, com introdução e final próprios. A autoria e as permissões das composições de referência ainda não foram confirmadas para lançamento. Nenhuma fala ou amostra da ligação está nos arquivos.

A montagem usou gravações instrumentais CC0 do [Meta Open Sound](https://github.com/facebookincubator/Meta-open-sound), da [Versilian Community Sample Library](https://github.com/sgossner/VCSL) e da [Versilian Studios Chamber Orchestra 2 CE](https://versilian-studios.com/vsco-community/), de Sam Gossner e Simon Dalzell, com edição de Elan Hickler. A licença das amostras instrumentais não descreve as composições de referência.
