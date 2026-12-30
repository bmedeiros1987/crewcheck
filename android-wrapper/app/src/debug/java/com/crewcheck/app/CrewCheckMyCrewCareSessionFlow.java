package com.crewcheck.app;

import java.net.URI;
import java.util.*;

/**
 * Debug source-set only. Decide, sem Android, o que cada página do login significa.
 * Guarda apenas categorias fixas e domínios; caminho, parâmetros e conteúdo nunca entram no diagnóstico.
 */
final class CrewCheckMyCrewCareSessionFlow {
    /** Portal oficial e os domínios de login já conhecidos. Outro domínio só abre com permissão da pessoa. */
    enum Portal {
        // Percurso descrito em docs/mycrewcare-sso-contract-inactive.md: portal, broker e Microsoft.
        MYCREWCARE("MyCrewCare", "mcctest_local", "api2.apicrewcare.com", "/LATAM/mytravel.aspx",
            Set.of("sso2.apihotels.com", "login.microsoftonline.com")),
        // O login da LATAM passa pelo Google. Se ele recusar o WebView, o teste registra a recusa; não há disfarce.
        IFLIGHT("iFlight", "mcctest_iflight", "iflightla.ibsplc.aero", "/iflight-cwp/web/getMainPage",
            Set.of("accounts.google.com", "accounts.google.com.br", "accounts.youtube.com"));
        final String label, account, host, path;
        final Set<String> loginHosts;
        Portal(String label, String account, String host, String path, Set<String> loginHosts) {
            this.label = label; this.account = account; this.host = host; this.path = path; this.loginHosts = loginHosts;
        }
        String entry() { return "https://" + host + path; }
    }
    static final String PROFILE = "https://api2.apicrewcare.com/LATAM/userprofile.aspx";
    enum Place { HOME, NEW_PORTAL, PROFILE, LOGIN, PORTAL, SSO, APPROVED, BLOCKED }
    enum State { IDLE, CHECKING, LOGIN, CONFIRMING, CONNECTED, OPENED, EXPIRED, UNVERIFIED }

    // Portal novo do MyCrewCare: destino do login oficial no teste físico de 28/12/2026 (PR #1525). Domínio exato.
    private static final String NEW_MYCREWCARE_HOST = "mccplus.apps-apiglobalsolutions.com";
    private static final int TRACE_LIMIT = 40;

    private final Portal portal;
    private final Set<String> approved = Collections.synchronizedSet(new HashSet<>());
    private final ArrayDeque<String> trace = new ArrayDeque<>();
    private State state = State.IDLE;
    private boolean hadSession;

    CrewCheckMyCrewCareSessionFlow(Portal portal, boolean hadSession) { this.portal = portal; this.hadSession = hadSession; }

    State state() { return state; }

    /** Domínio HTTPS exato em minúsculas, ou null quando a URL não serve para navegação. */
    static String host(String url) {
        URI uri = parse(url);
        return uri == null ? null : uri.getHost().toLowerCase(Locale.ROOT);
    }

    // Só origem e caminho são interpretados: parâmetros do login podem ter caracteres que URI recusa.
    private static URI parse(String url) {
        if (url == null) return null;
        try {
            URI uri = URI.create(url.split("[?#]", 2)[0]);
            boolean valid = "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443);
            return valid ? uri : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    Place place(String url) {
        URI uri = parse(url);
        if (uri == null) return Place.BLOCKED;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (host.equals(portal.host)) {
            String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
            if (path.equals(portal.path.toLowerCase(Locale.ROOT))) return Place.HOME;
            if (path.equals("/latam/userprofile.aspx")) return Place.PROFILE;
            return path.equals("/main/login.aspx") || path.equals("/latam/login.aspx") ? Place.LOGIN : Place.PORTAL;
        }
        if (portal == Portal.MYCREWCARE && host.equals(NEW_MYCREWCARE_HOST)) return Place.NEW_PORTAL;
        if (portal.loginHosts.contains(host)) return Place.SSO;
        return approved.contains(host) ? Place.APPROVED : Place.BLOCKED;
    }

    /** Pode ser chamado fora da thread principal. Recursos da página só precisam de HTTPS. */
    boolean allows(String url, boolean mainFrame) {
        return mainFrame ? place(url) != Place.BLOCKED : url != null && !url.toLowerCase(Locale.ROOT).startsWith("http:");
    }

    /** Autorização dada pela pessoa, para um domínio exato, somente enquanto a tela estiver aberta. */
    boolean approve(String host) {
        if (host == null || !host.equals(host("https://" + host + "/")) || !host.contains(".")) return false;
        return approved.add(host);
    }

    /** Página em que o Google recusa o login por estar dentro de um aplicativo. */
    static boolean refusedByGoogle(String url) {
        URI uri = parse(url);
        if (uri == null || !"accounts.google.com".equalsIgnoreCase(uri.getHost()) || uri.getPath() == null) return false;
        String path = uri.getPath().toLowerCase(Locale.ROOT);
        return path.endsWith("/signin/rejected") || path.endsWith("/oauth/error");
    }

    void checking() { state = State.CHECKING; }

    /** Página carregada. A URL sozinha não prova a sessão: a página inicial ainda precisa ser confirmada. */
    State finished(String url) {
        switch (place(url)) {
            case HOME: return state = State.CONFIRMING;
            case PROFILE: return state;
            // O domínio não prova que a conta entrou; falta conhecer o marcador da página autenticada.
            case NEW_PORTAL: return state = State.OPENED;
            case LOGIN: case SSO: case APPROVED:
                return state = hadSession || state == State.EXPIRED ? expire() : State.LOGIN;
            case PORTAL: return state = state == State.EXPIRED ? State.EXPIRED : State.LOGIN;
            default: return state;
        }
    }

    private State expire() { hadSession = false; return State.EXPIRED; }

    State confirmed(boolean identityRead) {
        if (state != State.CONFIRMING) return state;
        if (identityRead) hadSession = true;
        return state = identityRead ? State.CONNECTED : State.UNVERIFIED;
    }

    void forget() { hadSession = false; approved.clear(); trace.clear(); state = State.IDLE; }

    void trace(long seconds, String event, String url) {
        if (trace.size() == TRACE_LIMIT) trace.removeFirst();
        Place place = place(url);
        String where = place == Place.SSO || place == Place.NEW_PORTAL || place == Place.APPROVED || place == Place.BLOCKED
            ? place + " " + (host(url) == null ? "endereço inválido" : host(url)) : place.toString();
        trace.addLast("+" + seconds + "s " + event + " " + where);
    }

    void trace(long seconds, String event) {
        if (trace.size() == TRACE_LIMIT) trace.removeFirst();
        trace.addLast("+" + seconds + "s " + event);
    }

    String diagnostics() { return String.join("\n", trace); }
}
