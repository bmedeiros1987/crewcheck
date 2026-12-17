# CrewCheck Agora — homologação Android

Widget nativo para o launcher, em um APK independente (`com.crewcheck.agora.qa`), sem conta, rede, GPS, notificações ou acesso à escala. Não substitui o CrewCheck e não publica na Play. As refeições, horários, temperatura e trajetória da prévia são exemplos; nenhum dado vem de usuários. O widget distingue apresentação de traslado confirmado, e não inventa horário quando o exemplo não tem traslado.

1. Instale o APK de QA e mantenha pressionada a tela inicial → Widgets → CrewCheck Agora • QA.
2. Adicione duas instâncias; configure **Pernoite** com e sem traslado confirmado, e ligue Meteorologia só em uma delas.
3. Redimensione para detalhado para ver o indicador do trajeto e o clima; a engrenagem edita só a instância tocada.
4. Toque no cartão para abrir a prévia interativa com as escolhas daquele widget. Ajustes feitos dentro da prévia são temporários: use a engrenagem para salvar. O portão de exemplo só é exibido na prévia, se ativado no widget e no cenário aplicável. Os efeitos não rodam continuamente no launcher; ali aparecem ícones e progressão de exemplo.
5. Antes de qualquer uso operacional, validar no launcher real (inclusão, reconfiguração, redimensionamento e comportamento após o horário do evento) e ligar fonte datada e vinculada à conta. O launcher mostra a hora no fuso do aparelho, não um cronômetro em segundos. A animação fica no app. Esta build não é um alarme e não deve ser usada para tarefas reais.

Teste do modelo, com Java 17:
```sh
d=qa/crewcheck-agora-android
out=$(mktemp -d)
javac -d "$out" "$d/src/main/java/com/crewcheck/agora/"{AgoraState,AgoraPreview}.java "$d/test/AgoraFixture.java"
java -cp "$out" com.crewcheck.agora.AgoraFixture
```

Build local com Android SDK 36, AGP 8.11.1, Gradle 8.13 e JDK 17:
```sh
gradle -p qa/crewcheck-agora-android --no-daemon assembleDebug
```

### Toque na prévia em Android 15

O teste `AgoraHostSmoke` usa um host privado da variante debug com tarefa própria. Ele deve abrir a prévia pelos cartões A → B → A. Para cada toque, exige criação e retomada de uma nova prévia, confere o ID recebido ao retomar e o ID antes de verificar a WebView. A prévia B deve indicar “Traslado a confirmar” e ocultar o trajeto. A terceira prévia deve recuperar as escolhas de A. A configuração anterior, o host em primeiro plano ou um ID que só foi corrigido depois da retomada não satisfazem o teste.

O teste de modelo em Java e as simulações locais não confirmam o despacho de toque pelo sistema. O aceite no emulador exige o teste instrumentado completo com a saída `AGORA_NATIVE_SMOKE_PASS`. Este ensaio usa apenas conteúdo local fictício, sem leitura da conta ou emissão de avisos.
