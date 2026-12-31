# Ponte Android restrita à página oficial

**Estado: HOLD.** Nada aqui ativa função, compra, permissão ou aviso. Vale só a partir de um APK novo.

## O problema

`addJavascriptInterface` mostra o objeto a **todos os quadros** da página, inclusive páginas de terceiros
incorporadas, como o mapa do Google na tela inicial, e não informa quem chamou.

| Objeto | O que um quadro incorporado alcançava |
| --- | --- |
| `AndroidCrewCheckBilling` | consultar planos, abrir a tela de compra, restaurar e confirmar compra |
| `AndroidCrewCheckIFlight` | abrir a tela do portal e iniciar a importação |
| `AndroidCrewCheckNative` | permissões, localização, avisos, downloads, relógio, resumo do Life, links externos |
| `AndroidCrewCheckHealth` | pedidos ao Health Connect (entra na preparação do build) |

A compra ainda exige a confirmação da pessoa na tela do Google Play. Não há indício de uso indevido.

## A proteção

- A tela principal usa `CrewCheckGuardedWebView`. Todo objeto registrado nela, também pela preparação do build,
  fica atrás de `CrewCheckBridgeGate`, que só responde a quem tem uma chave aleatória por tela.
- A chave existe só no script instalado no quadro principal dos endereços oficiais (`crewcheck.online`,
  `www.crewcheck.online`, `crewcheck.onrender.com`, sempre em https). Ele recria os mesmos nomes e métodos
  síncronos, então o site não muda.
- Em WebView antigo, sem script no início do documento, o mesmo script entra quando a página abre. A chave
  só é enviada se o endereço atual for oficial. **Limite aceito:** nesses aparelhos a ponte pode chegar depois do
  primeiro código do site, e partes que a procuram uma única vez (aviso de atualização da Play, atualização web)
  podem não encontrá-la até reabrir. O site já é compilado para Chrome 107 ou mais novo; falta confirmar em aparelho
  se algum WebView que o abre cai nesse caso.

## O que fica de fora

- `AndroidCrewCheckPortal`, na tela separada do iFlight, funciona de propósito dentro do portal da empresa. A
  troca dessa tela pelo navegador oficial é assunto da #1446.
- `http://localhost` e `10.0.2.2`, aceitos na navegação de builds de teste, não recebem a ponte.
- Código que rode dentro da própria página oficial continua com acesso, como antes.

## Provas

`Android bridge gate` na CI roda em emulador próprio e descartável, com WebView real, páginas e objetos fictícios,
sem rede: página oficial com os mesmos métodos, quadros incorporados e outros sites sem acesso, e um controle que
mostra o acesso indevido quando a proteção não está presente. Compra, portal e Health Connect reais não são testados.

## Teste físico pendente

Em aparelho de teste, sem compra: abrir o app, conferir que planos aparecem e que a tela de compra abre e é
cancelada; pedir localização e avisos; importar um PDF; salvar um arquivo em Downloads; sincronizar o relógio; abrir
a Home com o mapa.
