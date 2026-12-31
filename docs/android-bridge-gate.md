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
| `AndroidCrewCheckHealth` | ponte de saúde (entra na preparação do build). No app da loja ela está desligada e só devolve `false` |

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

- Respostas do app (compra, localização, saúde, escala importada) que chegam depois que a página mudou não são
  entregues a outro endereço: a própria página confere a origem no instante em que o código roda. O PDF
  importado já é montado com essa conferência no mesmo código, sem uma cópia a mais do arquivo. Um envio acima de
  1 milhão de caracteres sem a conferência própria é recusado, com aviso na tela, em qualquer página.

- PDF compartilhado com o app (`SharedPdfDelivery`): só conta como recebido quando a página oficial confirma com o
  mesmo identificador, no fim de uma importação concluída e com a escala relida do armazenamento do aparelho. Aparelho
  sem espaço conta como não importado. Importação cancelada ou com erro solta o arquivo e o app diz
  que não importou. Até lá o app guarda o arquivo. Cada página recebe o arquivo uma vez; se a
  página mudar ou recarregar antes da confirmação, a próxima página oficial recebe de novo, com o mesmo identificador, e a
  página anterior não pode mais pegar nem recusar o arquivo. Se a sessão vencer no meio da importação, o app entrega de
  novo e o arquivo espera a mesma pessoa entrar.
  Um segundo PDF espera a resposta do primeiro; o mesmo PDF compartilhado de novo não vira outra importação. Se a
  página não começar a importar em 10 minutos, não terminar em 30, ou se a pessoa sair ou trocar de conta, o arquivo é descartado com aviso.
  O PDF pertence à conta, pelo identificador e nunca pelo e-mail: antes de importar, a página pergunta ao servidor de quem
  é o token em uso, e o app só entrega o recibo da importação a essa conta. Compartilhado por quem estava dentro, é só
  dessa conta, também depois de recarregar ou reabrir o app. Compartilhado sem ninguém dentro, só entra se a pessoa
  aceitar importar naquela conta; a pergunta não mostra o arquivo. Sem conexão para confirmar a conta, não importa.
  A confirmação exige o recibo e a escala gravada para a mesma conta. Sem confirmação em 60 segundos, sem memória ou se a tela for perdida, o app avisa e não diz que recebeu.

  Se o Android fechar o app e reabrir a tela, só o PDF que a abriu e ainda estava à espera é lido de novo; um já
  respondido, descartado ou vencido não é oferecido a quem abrir, e o que não puder ser lido é avisado como perdido.
  Para isso o aparelho guarda por até 40 minutos só um código e a hora, nunca o nome nem o conteúdo do arquivo; se o app
  cair com um PDF à espera, a próxima abertura avisa que ele se perdeu.
  Limites, que ficam para a #1039 e a #825: o arquivo fica só na memória, então se o Android encerrar o app pode ser preciso
  compartilhar de novo; a conta é conferida pela página, não pelo próprio app; os
  aplicativos já instalados seguem o contrato antigo, e uma cópia antiga do site em cache solta o arquivo sem que o app
  declare sucesso; e o site instalado pelo navegador (PWA) segue como estava.

- O resumo do app Life, que vem de outro app do aparelho, entra na página só como dado. Antes o texto dele era
  colado no código da página oficial.

## O que ela não promete

- **Não isola quadros da mesma origem.** Um quadro de `https://crewcheck.online` dentro da página oficial é o mesmo
  site: o navegador deixa que ele use `top` e, por ali, a ponte. Um canal nativo que confira `isMainFrame` também não
  resolve sozinho, porque esse quadro pode mandar a página principal chamar por ele. A barreira é contra **outra
  origem**. O único quadro da mesma origem hoje é o manual (`/manual.html`), página nossa. Conteúdo não confiável precisa
  vir de outra origem ou de um quadro com `sandbox` sem `allow-same-origin`.
- Código que rode dentro da própria página oficial continua com acesso, como antes.
- `AndroidCrewCheckPortal`, na tela separada do iFlight, funciona de propósito dentro do portal da empresa. A
  troca dessa tela pelo navegador oficial é assunto da #1446.
- `http://localhost` e `10.0.2.2`, aceitos na navegação de builds de teste, não recebem a ponte.

## Assinaturas dos métodos antigos

Lidas do código preparado para o build: Native 33, iFlight 1, Billing 6, Health 2. Todas recebem só texto ou booleano,
devolvem booleano, texto ou nada, e nenhum nome se repete no mesmo objeto (sem sobrecarga). A regressão falha se isso mudar.

| Valor enviado | Antes | Agora |
| --- | --- | --- |
| texto, texto vazio, acentos, JSON | igual | igual |
| `null` em texto; `null` ou texto em booleano | `null`; `false` | igual |
| inteiro pequeno ou booleano em texto | vira texto | igual |
| quantidade errada de argumentos, falha no Android | erro na página | igual |
| texto nulo devolvido pelo Android | `undefined` | igual |
| `undefined` em texto | texto `undefined` | `null` |
| objeto em texto | texto `undefined` | o próprio JSON |
| número grande em texto | `1.7e+12` | todos os dígitos |

As três últimas linhas são diferenças aceitas: o horário dos avisos já vai como texto, e nos métodos de compra `null`
é tratado como conta ausente.

## Provas

`Android bridge gate` na CI roda em emulador próprio e descartável, com WebView real, páginas e objetos fictícios,
sem rede:

- página oficial com os mesmos métodos desde o primeiro código, e conversões comparadas com a ponte da plataforma;
- quadro de outra origem sem acesso pela própria janela, por `parent` ou por `top`;
- quadro da origem oficial alcançando a ponte por `top`, registrado como limite;
- oficial, outro site e oficial de novo na mesma tela, com respostas atrasadas, também no caminho de WebView antigo;
- texto de 48 milhões de caracteres, equivalente ao maior arquivo que o app salva ou importa (35 MB), nos dois sentidos;
- troca para outro site antes, durante e depois da entrega de arquivos fictícios de 2 e 48 milhões de caracteres;
- entrega do PDF compartilhado: confirmação só com o identificador certo, uma entrega por página, troca de página antes
  e durante a entrega, recarga, resposta atrasada da página anterior, conta trocada, recriada com o mesmo e-mail ou ausente, o mesmo arquivo em duas telas, falta de confirmação, falta de memória e arquivo de 35 MB. A página do teste é fictícia;
  a tela real do CrewCheck, que exige conta, não entra;
- controle que mostra o acesso indevido quando a proteção não está presente.

Um segundo trabalho instala o app real da main, com outro identificador, e depois esta versão por cima, também em
emulador descartável e sem rede. O site é o que vai dentro do APK, então não há consulta à produção. Ele confere que:

- na versão anterior sem a proteção, um quadro de outra origem alcança a ponte; na nova, não;
- o que o site guardou no aparelho continua lá;
- um aviso fictício marcado pela versão anterior chega com a nova instalada e ainda fechada;
- as quatro pontes, as permissões e um aviso novo funcionam depois da atualização.

O emulador não comprova o app físico. Compra e portal reais não são testados. O Health Connect não faz parte do app da loja (`store-policy.gradle`).

## Achado fora desta mudança

- O app não confere a assinatura de quem fornece o resumo do Life.

## Teste físico pendente

Em aparelho de teste, sem compra: abrir o app, conferir que planos aparecem e que a tela de compra abre e é
cancelada; pedir localização e avisos; importar um PDF; salvar um arquivo em Downloads; sincronizar o relógio; abrir
a Home com o mapa.
