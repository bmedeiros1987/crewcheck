# Teste de sessão real: MyCrewCare e iFlight

Aplicativo separado (`com.crewcheck.app.mcctest`, somente source set `debug`), com dois atalhos: **Teste MyCrewCare** e **Teste iFlight**.
O diagnóstico antigo ficou sem ícone, para não ser confundido com eles.
Não substitui o CrewCheck instalado e não é publicado. Os gates `RELEASE_ENABLED` e `MYCREWCARE_UI_ENABLED` continuam desligados.

## Decisão que autoriza a sessão no celular

Em 28/12/2026 o dono do app escolheu manter a sessão do MyCrewCare salva só no celular até expirar. O servidor continua sem senha, código, cookie ou token.

## Por que o login anterior parava

O diagnóstico físico `MCC-ROUTE` é compatível com o percurso já descrito em `mycrewcare-sso-contract-inactive.md`: depois do e-mail, o portal passa por
`/LATAM/SSOLogin.aspx`, pelo broker `sso2.apihotels.com` e pela Microsoft. A tela anterior só aceitava duas páginas. Este teste aceita o portal e esses
domínios exatos; qualquer outro é barrado, mostrado pelo nome e só abre se a pessoa permitir.

## O que cada teste responde

- **MyCrewCare:** o login conclui no WebView? A sessão sobrevive a fechar o app? Por quanto tempo? O leitor atual reconhece as páginas reais?
- **iFlight:** o Google aceita o login num WebView que se identifica como WebView? Se recusar, aparece `GOOGLE-WEBVIEW` e o caminho segue sendo navegador oficial + PDF.
  Nenhuma página do iFlight é lida ou clicada pelo app; o teste registra apenas se um PDF foi oferecido.

## Resultado de 28/12/2026 e portal novo

No celular do dono do app, o login pela Microsoft terminou em `mccplus.apps-apiglobalsolutions.com`, um portal novo, e não em My Travel.
Esse domínio exato passou a ser reconhecido, mas o app diz só que o portal **abriu**: ainda não conhecemos o marcador da página autenticada, e o leitor atual só entende o portal antigo.

**Copiar estrutura**, sempre por toque, descreve o formato do que está visível para escrevermos o novo leitor. É recusado por padrão: palavras, nomes
técnicos, tags, papéis e trechos do endereço só saem se estiverem nas listas fixas do script. O resto vira forma (`Xx`, `99:99`) ou apelido local (`x1`).
Elementos ocultos, campos, links e parâmetros não entram, e a saída tem limite de linhas e de tamanho. O texto fica na tela para a pessoa conferir antes de colar.

## Limites

- User-Agent original, sem disfarce. Senha, formulário e cookies não são lidos. Ciência fica somente com o tripulante.
- O diagnóstico copiado contém categorias, domínios, tempos e versões. Não contém caminhos, parâmetros, matrícula ou reservas.
- Reservas ficam na memória da tela, sem importação.
- Falta confirmar se os portais permitem leitura automática. Sem isso, nada daqui vai para a versão publicada.
