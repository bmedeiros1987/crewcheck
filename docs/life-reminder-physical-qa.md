# Teste físico isolado dos lembretes do CrewCheck Life

Situação: preparado, **não executado**. Não substitui a revisão da PR e não autoriza publicação.

O workflow `Life selective reminder contract` gera o arquivo `CrewCheck-Life-Isolated-QA`.
É um app separado, com outro identificador e o nome "CrewCheck Teste Life Isolado".
Ele não tem internet, conta, escala nem tela do CrewCheck. Usa o registro, o alarme e o
receptor reais com textos marcados "TESTE". O app CrewCheck instalado não é alterado.

Anotar modelo, versão do Android e o `sha256` do arquivo `receipt.json`.

| # | Passo | Resultado esperado |
|---|---|---|
| 1 | Abrir e tocar em 1 | Android pede a permissão de notificação |
| 2 | Tocar em 2, sair com Home e esperar | Um aviso "TESTE · lembrete do Life" perto do horário mostrado |
| 3 | Tocar em 2 duas vezes seguidas | Um aviso só, no horário do segundo toque |
| 4 | Tocar em 2, depois 3, depois 4 | O aviso do Life não chega; "TESTE · outro módulo" chega |
| 5 | Repetir o 4 com a tela bloqueada | Mesmo resultado |
| 6 | Tocar em 2, tirar o app dos recentes, reabrir e tocar em 4 | O aviso do Life não chega |
| 7 | Tocar em 2, forçar parada, reabrir e tocar em 2 | Um aviso, do segundo toque |
| 8 | Negar notificações nos ajustes e tocar em 2 | Estado `failed`, nunca `accepted` |
| 9 | Tocar em 2 e depois em 5 | O aviso da conta anterior não chega |
| 10 | Tocar em 2, reiniciar o aparelho e abrir | O aviso não volta sozinho |

Não coberto aqui: o canal entre a tela e o Android (`CrewCheckLifeHost`), que só aceita
`https://crewcheck.online` no quadro principal (coberto no emulador da CI; um quadro da própria origem oficial é o mesmo site e pode
usá-lo por `top`), e a atualização por cima do app antigo.
Os dois exigem um APK de teste do app completo e autorização à parte.

Ao terminar, desinstalar o app de teste.
