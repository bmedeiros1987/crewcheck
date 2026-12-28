package com.crewcheck.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.webkit.WebViewBuilder;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.DateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;
import com.crewcheck.app.CrewCheckMyCrewCareSessionFlow.Portal;
import com.crewcheck.app.CrewCheckMyCrewCareSessionFlow.State;
import static com.crewcheck.app.CrewCheckMyCrewCarePortalV3.*;

/**
 * Debug source-set only. Valida o login real no MyCrewCare oficial e quanto tempo a sessão dura.
 * A sessão fica no perfil isolado do WebView deste aparelho. Formulário, senha e cookies não são lidos,
 * nada é enviado a servidor e nada é importado. As reservas lidas ficam só na memória da tela.
 */
@WebViewBuilder.Experimental
public class CrewCheckMyCrewCareSessionTestActivity extends Activity {
    private static final String CONNECTED_AT = "connectedAt", CONFIRMED_AT = "confirmedAt";
    private static final long RECHECK_MS = 10 * 60_000, READ_LIMIT_MS = 90_000, OPEN_LIMIT_MS = 30_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final CrewCheckMyCrewCareProfile profiles = new CrewCheckMyCrewCareProfile();
    private final ObservedAcquisition acquisition = new ObservedAcquisition();
    private final long openedAt = SystemClock.elapsedRealtime();
    private SharedPreferences times;
    private CrewCheckMyCrewCareSessionFlow flow;
    private WebView page;
    private LinearLayout root;
    private TextView status, address, result;
    private ScrollView resultArea;
    private Button connect, read, allow, copy, leave;
    private String employeeId, username, blockedHost, readStep = "";
    private boolean reading, leaving;
    private long checkedAt;
    private final Runnable openingLate = this::openingLate;

    Portal portal() { return Portal.MYCREWCARE; }
    private boolean readsStays() { return portal() == Portal.MYCREWCARE; }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        times = getSharedPreferences("session_test_" + portal().account, MODE_PRIVATE);
        flow = new CrewCheckMyCrewCareSessionFlow(portal(), times.getLong(CONNECTED_AT, 0) > 0);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        root.setOnApplyWindowInsetsListener((view, insets) -> { applyInsets(view, insets); return insets; });
        status = text(18);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        address = text(13);
        allow = button("", view -> allowBlockedHost());
        allow.setVisibility(View.GONE);
        LinearLayout first = row(), second = row();
        connect = rowButton(first, "Entrar no " + portal().label, view -> check());
        read = rowButton(first, "Ler pernoites", view -> { if (flow.state() == State.OPENED) copyStructure(); else readStays(); });
        if (!readsStays()) read.setVisibility(View.GONE);
        copy = rowButton(second, "Copiar diagnóstico", view -> copyDiagnostics());
        leave = rowButton(second, "Sair e apagar sessão", view -> forgetSession());
        result = text(16);
        result.setTextIsSelectable(true);
        root.removeView(result);
        resultArea = new ScrollView(this);
        resultArea.addView(result);
        root.addView(resultArea, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
        show("Versão de teste do " + portal().label,
            "1. Toque em Entrar e faça o login na página oficial, marcando a opção de continuar conectado.\n\n"
            + (readsStays() ? "2. Quando aparecer Conectado, toque em Ler pernoites.\n\n"
                : "2. Se o portal abrir, gere o relatório da escala em PDF como de costume. Não confirme ciência por aqui.\n\n")
            + "3. Feche e abra de novo ao longo dos dias para vermos quanto tempo a sessão dura.\n\n"
            + "O login fica salvo somente neste celular. O CrewCheck não lê sua senha nem seus códigos, "
            + "e este teste não altera sua escala.");
        refreshButtons();
        // Carregar o WebView trava a tela por alguns instantes: primeiro desenha, depois carrega.
        root.post(() -> root.post(this::openSavedSession));
    }

    private void openSavedSession() {
        if (isDestroyed() || flow.state() != State.IDLE) return;
        if (!profiles.isSupported()) {
            show("Este celular ainda não suporta a sessão isolada",
                "Atualize o Android System WebView e o Chrome na Play Store e abra este teste de novo.");
        } else if (times.getLong(CONNECTED_AT, 0) > 0) check();
    }

    @Override protected void onStart() {
        super.onStart();
        // Uma consulta ao voltar para a tela; nada roda com o app fechado.
        if (flow.state() == State.CONNECTED && !reading && SystemClock.elapsedRealtime() - checkedAt >= RECHECK_MS) check();
    }

    @Override public void onBackPressed() {
        if (page != null && page.getVisibility() == View.VISIBLE && page.canGoBack()) page.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        acquisition.cancel();
        closePage();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    // ---- sessão

    private void check() {
        if (reading || leaving) return;
        if (!profiles.isSupported()) { trace("toque sem suporte"); fail("MCC-PROFILE-SUPPORT", "Atualize o Android System WebView e o Chrome na Play Store e tente de novo."); return; }
        checkedAt = SystemClock.elapsedRealtime();
        blockedHost = null;
        flow.checking();
        trace("abrir");
        show("Abrindo o " + portal().label + "…", "Aguarde. A página aparece logo abaixo.");
        main.removeCallbacks(openingLate);
        main.postDelayed(openingLate, OPEN_LIMIT_MS);
        try {
            if (page == null) page = createPage();
            page.setVisibility(View.VISIBLE); // Visível desde o toque: uma página lenta não parece um botão parado.
            page.loadUrl(portal().entry());
        } catch (RuntimeException error) {
            closePage();
            fail("MCC-WEBVIEW", "Não foi possível abrir a página neste celular.");
        }
        refreshButtons();
    }

    private void openingLate() {
        if (flow.state() != State.CHECKING || blockedHost != null) return;
        trace("MCC-SLOW em " + (page == null ? 0 : page.getProgress()) + "%");
        show("O portal está demorando para abrir", "Se a página abaixo continuar em branco, toque em Copiar diagnóstico e envie na conversa.");
    }

    private WebView createPage() {
        final WebView view = profiles.create(this, portal().account);
        view.setSaveEnabled(false);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true); // A página oficial executa o próprio login.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int percent) {
                if (v == page && flow.state() == State.CHECKING && blockedHost == null && percent < 100)
                    status.setText("Abrindo o " + portal().label + "… " + percent + "%");
            }
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        });
        view.setDownloadListener((url, agent, disposition, type, length) -> downloadSeen(url, type));
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (flow.allows(url, request.isForMainFrame())) return false;
                if (request.isForMainFrame()) blocked(v, url);
                return true;
            }
            // Cobre POST, que não passa por shouldOverrideUrlLoading. Executa fora da thread principal.
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (flow.allows(url, request.isForMainFrame())) return null;
                if (request.isForMainFrame()) main.post(() -> blocked(v, url));
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
                if (v != page) return;
                if (!flow.allows(url, true)) { blocked(v, url); return; }
                address.setText("Página: " + CrewCheckMyCrewCareSessionFlow.host(url));
            }
            @Override public void onPageFinished(WebView v, String url) { if (v == page) pageFinished(url); }
            @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (v == page && request.isForMainFrame()) loadFailed("MCC-NETWORK " + error.getErrorCode(),
                    "Sem conexão com o portal. Sua sessão não foi apagada; tente de novo com internet.");
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse response) {
                if (v == page && request.isForMainFrame()) loadFailed("MCC-HTTP " + response.getStatusCode(),
                    "O portal respondeu com erro. Tente de novo mais tarde.");
            }
            @Override public void onReceivedSslError(WebView v, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (v == page) loadFailed("MCC-TLS", "A conexão segura foi recusada. Tente em outra rede.");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                if (v == page) { closePage(); fail("MCC-RENDERER", "A página foi encerrada pelo celular. Toque em Conferir sessão."); }
                return true;
            }
        });
        root.addView(view, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 3));
        return view;
    }

    private void pageFinished(String url) {
        if (blockedHost != null || !flow.allows(url, true) || flow.state() == State.IDLE) return;
        State before = flow.state();
        if (before == State.CONFIRMING && flow.place(url) == CrewCheckMyCrewCareSessionFlow.Place.PROFILE) { confirmIdentity(); return; }
        State now = flow.finished(url);
        flow.trace(elapsed(), "página", url);
        main.removeCallbacks(openingLate);
        if (CrewCheckMyCrewCareSessionFlow.refusedByGoogle(url)) {
            page.setVisibility(View.GONE);
            fail("GOOGLE-WEBVIEW", "O Google recusou o login dentro do aplicativo.");
            return;
        }
        switch (now) {
            case CONFIRMING:
                if (!readsStays()) { portalOpened(); break; }
                page.setVisibility(View.GONE);
                show("Login feito. Confirmando seu perfil…", null);
                page.loadUrl(CrewCheckMyCrewCareSessionFlow.PROFILE);
                break;
            case OPENED:
                page.setVisibility(View.VISIBLE);
                show("O MyCrewCare novo abriu", "Se já estiver na sua conta, abra um pernoite na página acima e toque em Copiar estrutura. "
                    + "A cópia mostra só o formato da página: nomes, datas, telefones e números saem mascarados.");
                break;
            case EXPIRED:
                if (before != State.EXPIRED) trace("sessão expirada");
                page.setVisibility(View.VISIBLE);
                show("Sua sessão do " + portal().label + " expirou", expiryDetail() + " Entre de novo na página abaixo.");
                break;
            case LOGIN:
                page.setVisibility(View.VISIBLE);
                show("Entre com seu login do " + portal().label, "Confira o endereço da página antes de digitar a senha.");
                break;
            default:
        }
        refreshButtons();
    }

    /** iFlight: só mede se o login funciona e quanto dura. Nada é lido nem clicado na página. */
    private void portalOpened() {
        flow.confirmed(true);
        recordConfirmation();
        page.setVisibility(View.VISIBLE);
        show("O iFlight abriu dentro do app", "Login feito em " + time(CONNECTED_AT) + ".\nGere o PDF da escala abaixo e depois toque em Copiar diagnóstico. Não confirme ciência por aqui.");
    }

    private void downloadSeen(String url, String type) {
        boolean pdf = type != null && type.toLowerCase(Locale.ROOT).startsWith("application/pdf");
        trace("download " + (url.startsWith("blob:") ? "gerado na página" : url.startsWith("https:") ? "do portal" : "outro") + (pdf ? ", PDF" : ", outro tipo"));
        if (!readsStays()) result.setText("O PDF apareceu para o app de teste. Ele não foi salvo nem lido. Toque em Copiar diagnóstico e envie na conversa.");
    }

    private void recordConfirmation() {
        long now = System.currentTimeMillis();
        SharedPreferences.Editor edit = times.edit().putLong(CONFIRMED_AT, now);
        if (times.getLong(CONNECTED_AT, 0) == 0) edit.putLong(CONNECTED_AT, now);
        edit.apply();
        profiles.flush(portal().account);
    }

    private void confirmIdentity() {
        final WebView source = page;
        try {
            String contract = "{\"schemaVersion\":3,\"operationalImportAllowed\":false,\"kind\":\"profile-before\",\"scope\":{\"accountId\":\""
                + portal().account + "\",\"sessionId\":\"identity\",\"requestId\":\"identity\",\"generation\":1},\"card\":{}}";
            source.evaluateJavascript(readerAsset() + "(" + contract + ");", raw -> { if (source == page) identityRead(raw); });
        } catch (IOException | RuntimeException error) { identityRead(null); }
    }

    /** Só com toque da pessoa. O texto aparece na tela antes de ela decidir enviar. */
    private void copyStructure() {
        final WebView source = page;
        if (source == null || flow.place(source.getUrl()) != CrewCheckMyCrewCareSessionFlow.Place.NEW_PORTAL) return;
        try {
            source.evaluateJavascript(asset("page-structure-v1.js") + "();", raw -> {
                if (source != page || flow.state() != State.OPENED) return;
                String text = null;
                try { text = (String) new JSONTokener(raw).nextValue(); } catch (JSONException | RuntimeException error) { /* tratado abaixo */ }
                if (text == null || text.isEmpty()) { fail("MCC-STRUCTURE", "Não consegui descrever esta página."); return; }
                trace("estrutura copiada");
                clip(text);
                show("Estrutura copiada", "Confira o texto abaixo e cole na conversa.\n\n" + text);
            });
        } catch (IOException | RuntimeException error) { fail("MCC-STRUCTURE", "Não consegui descrever esta página."); }
    }

    private void clip(String text) {
        getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Teste CrewCheck", text));
    }

    private void identityRead(String raw) {
        if (flow.state() != State.CONFIRMING) return;
        employeeId = username = null;
        try {
            JSONObject profile = new JSONObject((String) new JSONTokener(raw).nextValue()).getJSONArray("rows").getJSONObject(0);
            employeeId = profile.getString("employeeId");
            username = profile.getString("username");
        } catch (JSONException | RuntimeException error) { /* Perfil diferente do conhecido: tratado abaixo. */ }
        boolean identified = employeeId != null && username != null;
        flow.confirmed(identified);
        trace(identified ? "perfil confirmado" : "perfil não reconhecido");
        if (identified) {
            recordConfirmation();
            show("Conectado ao MyCrewCare", "Login feito em " + time(CONNECTED_AT) + ".\nSessão conferida em " + time(CONFIRMED_AT)
                + ".\n\nToque em Ler pernoites para ver hotel e transfer.");
        } else fail("MCC-PROFILE", "O login abriu, mas a página de perfil é diferente da esperada.");
        refreshButtons();
    }

    private String expiryDetail() {
        long start = times.getLong(CONNECTED_AT, 0), last = times.getLong(CONFIRMED_AT, 0);
        if (start == 0) return "";
        String detail = "Login feito em " + time(CONNECTED_AT) + "; última conferência válida em " + time(CONFIRMED_AT) + ".";
        trace("durou pelo menos " + (last - start) / 60_000 + " min e no máximo " + (System.currentTimeMillis() - start) / 60_000 + " min");
        times.edit().clear().apply(); // Só os horários: o próximo login começa outra contagem.
        return detail;
    }

    private void blocked(WebView view, String url) {
        if (view != page || blockedHost != null) return;
        String host = CrewCheckMyCrewCareSessionFlow.host(url);
        blockedHost = host == null ? "" : host;
        flow.trace(elapsed(), "bloqueado", url);
        view.stopLoading();
        view.setVisibility(View.GONE);
        if (host == null) show("O login tentou abrir um endereço inválido", "Nada foi aberto. Toque em Copiar diagnóstico e envie aqui na conversa.");
        else {
            show("O login quer abrir " + host, "Este endereço não estava previsto. Permita somente se for o que você vê no login pelo navegador.");
            allow.setText("Permitir " + host);
            allow.setVisibility(View.VISIBLE);
        }
        refreshButtons();
    }

    private void allowBlockedHost() {
        if (flow.approve(blockedHost)) { trace("domínio permitido pela pessoa"); check(); }
    }

    private void forgetSession() {
        if (leaving) return;
        leaving = true;
        acquisition.cancel();
        closePage();
        show("Apagando a sessão…", null);
        refreshButtons();
        profiles.clear(this, portal().account, (success, code) -> main.post(() -> {
            if (isDestroyed()) return;
            leaving = false; reading = false; blockedHost = employeeId = username = null;
            if (success) {
                times.edit().clear().apply();
                flow.forget();
                show("Sessão apagada deste celular", "Para usar de novo, toque em Entrar.");
            } else fail("MCC-CLEAR " + code, "Não consegui confirmar que a sessão foi apagada. Tente de novo ou desinstale este app de teste.");
            refreshButtons();
        }));
    }

    // ---- leitura das reservas (somente leitura, iniciada pela pessoa)

    private void readStays() {
        if (flow.state() != State.CONNECTED || reading || leaving) return;
        reading = true; readStep = "início";
        show("Lendo seus pernoites…", null);
        refreshButtons();
        try {
            ObservedScope scope = new ObservedScope(portal().account, UUID.randomUUID().toString(), UUID.randomUUID().toString(), employeeId, username, 0);
            ObservedSource pages = CrewCheckMyCrewCareObservedWebViewSource.prepare(this, profiles, scope);
            ObservedSource tracked = new ObservedSource() {
                private int details;
                @Override public void acquire(ObservedRequest request, ObservedPageCallback callback) {
                    readStep = request.kind.equals("detail") ? "reserva " + ++details : request.kind;
                    pages.acquire(request, callback);
                }
                @Override public void cancel(ObservedScope current) { pages.cancel(current); }
            };
            ObservedDeadline deadline = (milliseconds, timeout) -> {
                main.postDelayed(timeout, READ_LIMIT_MS); // Uma página por reserva: 30 s pode ser pouco em rede móvel.
                return () -> main.removeCallbacks(timeout);
            };
            if (!acquisition.begin(scope, tracked, deadline, (observed, error) -> main.post(() -> readFinished(observed, error))))
                readFinished(null, "observed-rejected");
        } catch (IOException | RuntimeException error) { readFinished(null, "observed-unavailable"); }
    }

    private void readFinished(ObservedResult observed, String error) {
        if (!reading || leaving || isDestroyed()) return;
        reading = false;
        if (observed == null) {
            trace("leitura parou em " + readStep + " (" + error + ")");
            fail("MCC-READ", "Não consegui ler os pernoites. Se a sessão tiver expirado, Conferir sessão mostra isso.");
        } else {
            trace("leitura concluída: " + observed.observations.size() + " reservas");
            show("Conectado: " + observed.observations.size() + " reservas lidas", describe(observed));
        }
        refreshButtons();
    }

    private static String describe(ObservedResult observed) {
        StringBuilder text = new StringBuilder("Confira com o portal. Horários locais, como o MyCrewCare informa.");
        for (Map<String, String> row : observed.observations) {
            text.append("\n\n").append(row.get("airport")).append(" · ").append(row.get("hotelName"))
                .append("\nSituação: ").append(row.get("confirmationRaw"))
                .append("\nEntrada: ").append(row.get("checkInWallDateTime").replace('T', ' '))
                .append("\nSaída: ").append(row.get("checkOutWallDateTime").replace('T', ' '))
                .append("\nTransfer para o hotel: ").append(row.get("toHotelPickupWallTime")).append(" · ").append(row.get("toHotelProvider"))
                .append("\nTransfer para o aeroporto: ").append(row.get("toAirportPickupWallTime")).append(" · ").append(row.get("toAirportProvider"));
        }
        return text.toString();
    }

    // ---- tela

    private void copyDiagnostics() {
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        String text = "Teste " + portal().label + "\nVersão: " + buildCommit() + "\nAndroid " + Build.VERSION.RELEASE + ", WebView "
            + (webView == null ? "ausente" : webView.versionName) + "\nPerfil isolado: " + (profiles.isSupported() ? "sim" : "não") + "\nEstado: " + flow.state() + "\n" + flow.diagnostics();
        clip(text);
        copy.setText("Diagnóstico copiado");
        main.postDelayed(() -> copy.setText("Copiar diagnóstico"), 3000);
    }

    private void loadFailed(String code, String message) {
        if (blockedHost != null) return;
        page.stopLoading();
        page.setVisibility(View.GONE);
        fail(code, message);
        blockedHost = ""; // Ignora o fim de carregamento da página de erro até a próxima conferência.
    }

    private void fail(String code, String message) {
        trace(code);
        show("Não deu certo desta vez", message + "\n\nCódigo: " + code + "\nToque em Copiar diagnóstico e envie na conversa.");
        refreshButtons();
    }

    private void show(String title, String detail) {
        status.setText(title);
        allow.setVisibility(View.GONE);
        result.setText(detail == null ? "" : detail);
        resultArea.scrollTo(0, 0);
    }

    private void refreshButtons() {
        boolean busy = reading || leaving, visible = page != null && page.getVisibility() == View.VISIBLE;
        connect.setText(flow.state() == State.IDLE ? "Entrar no " + portal().label : "Conferir sessão");
        connect.setEnabled(!busy);
        read.setText(flow.state() == State.OPENED ? "Copiar estrutura" : "Ler pernoites");
        read.setEnabled(!busy && (flow.state() == State.CONNECTED || flow.state() == State.OPENED));
        leave.setEnabled(!leaving);
        address.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    private void closePage() {
        WebView old = page;
        page = null;
        if (old == null) return;
        root.removeView(old);
        old.destroy();
    }

    private long elapsed() { return (SystemClock.elapsedRealtime() - openedAt) / 1000; }
    private void trace(String event) { flow.trace(elapsed(), event); }
    private String time(String key) {
        return DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date(times.getLong(key, 0)));
    }

    private String readerAsset() throws IOException { return asset("mycrewcare-transport-v3.js"); }
    private String buildCommit() {
        try { return asset("mcc-test-build.txt").trim(); } catch (IOException error) { return "local"; }
    }
    private String asset(String name) throws IOException {
        try (InputStream in = getAssets().open(name); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] block = new byte[4096];
            for (int size; (size = in.read(block)) != -1; ) out.write(block, 0, size);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    @SuppressWarnings("deprecation")
    private void applyInsets(View view, WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Insets edges = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
        } else view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
            insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
    }

    private TextView text(int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setTextColor(Color.rgb(20, 24, 40));
        view.setPadding(dp(16), dp(8), dp(16), dp(4));
        root.addView(view);
        return view;
    }

    private Button button(String label, View.OnClickListener action) {
        Button view = new Button(this);
        view.setText(label);
        view.setAllCaps(false);
        view.setOnClickListener(action);
        root.addView(view);
        return view;
    }

    private LinearLayout row() {
        LinearLayout row = new LinearLayout(this);
        root.addView(row);
        return row;
    }

    private Button rowButton(LinearLayout row, String label, View.OnClickListener action) {
        Button view = button(label, action);
        root.removeView(view);
        row.addView(view, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        return view;
    }
}
