package com.crewcheck.app;

import com.crewcheck.app.CrewCheckMyCrewCareSessionFlow.*;

/** Percursos sintéticos do login. Nenhum endereço real com parâmetros, conta ou conteúdo. */
public final class SessionFlowHarness {
    static final String HOME = Portal.MYCREWCARE.entry(), PROFILE = CrewCheckMyCrewCareSessionFlow.PROFILE;
    static final String LOGIN = "https://api2.apicrewcare.com/Main/Login.aspx?ReturnUrl=%2fLATAM%2fmytravel.aspx";
    static final String MICROSOFT = "https://login.microsoftonline.com/synthetic-tenant/saml2?SAMLRequest=segredo|x";

    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
    static CrewCheckMyCrewCareSessionFlow flow(boolean had) {
        CrewCheckMyCrewCareSessionFlow flow = new CrewCheckMyCrewCareSessionFlow(Portal.MYCREWCARE, had);
        flow.checking();
        return flow;
    }

    public static void main(String[] args) {
        CrewCheckMyCrewCareSessionFlow first = flow(false);
        check(first.finished(LOGIN) == State.LOGIN, "primeiro acesso pede login, sem dizer que expirou");
        for (String step : new String[] {"https://api2.apicrewcare.com/LATAM/SSOLogin.aspx", "https://sso2.apihotels.com/sso/sp/startSSO.ping?a=b", MICROSOFT, "https://sso2.apihotels.com/sso/sp/ACS.saml2"}) {
            check(first.allows(step, true), "percurso oficial permitido " + step);
            check(first.finished(step) == State.LOGIN, "login em andamento " + step);
        }
        check(first.finished(HOME) == State.CONFIRMING, "a URL sozinha não conecta");
        check(first.finished(PROFILE) == State.CONFIRMING, "perfil carregado ainda não é perfil lido");
        check(first.confirmed(true) == State.CONNECTED, "perfil lido conecta");
        check(first.confirmed(false) == State.CONNECTED, "resposta repetida é ignorada");

        first.checking();
        check(first.finished(LOGIN) == State.EXPIRED, "sessão conhecida que volta ao login expirou");
        check(first.finished(MICROSOFT) == State.EXPIRED, "o aviso continua durante o novo login");
        check(first.finished(HOME) == State.CONFIRMING && first.confirmed(true) == State.CONNECTED, "reconecta");

        check(flow(true).finished(MICROSOFT) == State.EXPIRED, "expirou com o app fechado");
        CrewCheckMyCrewCareSessionFlow lost = flow(true);
        lost.finished(HOME);
        check(lost.finished(LOGIN) == State.EXPIRED, "expirou entre My Travel e Perfil");
        CrewCheckMyCrewCareSessionFlow changed = flow(false);
        changed.finished(HOME);
        check(changed.confirmed(false) == State.UNVERIFIED, "perfil diferente não vira conectado");

        String portal = "https://mccplus.apps-apiglobalsolutions.com/synthetic";
        CrewCheckMyCrewCareSessionFlow renewed = flow(false);
        renewed.finished(MICROSOFT);
        check(renewed.allows(portal, true) && renewed.finished(portal) == State.OPENED, "portal novo abre, sem afirmar que está conectado");
        check(renewed.finished(LOGIN) == State.LOGIN, "voltar ao login não é anunciado como sessão expirada sem prova");
        check(!renewed.allows("https://apps-apiglobalsolutions.com/", true) && !renewed.allows("https://x.mccplus.apps-apiglobalsolutions.com/", true), "somente o domínio exato do portal novo");

        CrewCheckMyCrewCareSessionFlow guard = flow(false);
        for (String bad : new String[] {null, "", "http://api2.apicrewcare.com/LATAM/mytravel.aspx", "https://user@api2.apicrewcare.com/LATAM/mytravel.aspx",
            "https://api2.apicrewcare.com:444/LATAM/mytravel.aspx", "https://api2.apicrewcare.com.evil.invalid/", "https://evil.invalid/?x=api2.apicrewcare.com",
            "https://accounts.google.com/signin", "intent://x", "javascript:alert(1)", "data:text/html,x", "file:///sdcard/x"})
            check(!guard.allows(bad, true) && guard.finished(bad) == State.CHECKING, "destino recusado " + bad);
        check(guard.allows("https://cdn.example.invalid/a.js", false) && guard.allows("blob:https://x", false) && !guard.allows("http://cdn.example.invalid/a.js", false), "recursos somente seguros");

        for (String bad : new String[] {null, "", "x", "a.invalid/path", "a.invalid:444", "u@a.invalid", "A.INVALID"}) check(!guard.approve(bad), "domínio inválido não é aprovado " + bad);
        check(guard.approve("login.example.invalid"), "domínio aprovado pela pessoa");
        check(guard.allows("https://login.example.invalid/x", true) && !guard.allows("https://sub.login.example.invalid/", true), "somente o domínio exato");
        guard.trace(3, "página", MICROSOFT);
        guard.trace(4, "bloqueado", "https://evil.invalid/caminho?token=segredo");
        String text = guard.diagnostics();
        check(text.contains("login.microsoftonline.com") && text.contains("evil.invalid"), "diagnóstico mostra domínios");
        check(!text.contains("segredo") && !text.contains("synthetic-tenant") && !text.contains("caminho"), "diagnóstico sem caminho nem parâmetros");
        for (int i = 0; i < 100; i++) guard.trace(i, "e" + i);
        check(guard.diagnostics().split("\n").length == 40 && guard.diagnostics().endsWith("e99"), "diagnóstico limitado aos últimos passos");
        guard.forget();
        check(guard.state() == State.IDLE && guard.diagnostics().isEmpty() && !guard.allows("https://login.example.invalid/x", true), "sair apaga tudo");

        CrewCheckMyCrewCareSessionFlow iflight = new CrewCheckMyCrewCareSessionFlow(Portal.IFLIGHT, false);
        iflight.checking();
        check(iflight.finished("https://accounts.google.com/v3/signin/identifier") == State.LOGIN, "iFlight pede login do Google");
        check(!iflight.allows(portal, true) && !iflight.allows(HOME, true) && !guard.allows(Portal.IFLIGHT.entry(), true), "um portal não abre o outro");
        check(iflight.finished(Portal.IFLIGHT.entry()) == State.CONFIRMING, "iFlight aberto");
        check(CrewCheckMyCrewCareSessionFlow.refusedByGoogle("https://accounts.google.com/v3/signin/rejected?x=1")
            && CrewCheckMyCrewCareSessionFlow.refusedByGoogle("https://accounts.google.com/signin/oauth/error?x=1")
            && !CrewCheckMyCrewCareSessionFlow.refusedByGoogle("https://accounts.google.com/v3/signin/identifier")
            && !CrewCheckMyCrewCareSessionFlow.refusedByGoogle("https://evil.invalid/signin/rejected"), "recusa do Google reconhecida");
        check(!Portal.IFLIGHT.account.equals(Portal.MYCREWCARE.account), "sessões separadas por portal");
        System.out.println("PASS session flow");
    }
}
