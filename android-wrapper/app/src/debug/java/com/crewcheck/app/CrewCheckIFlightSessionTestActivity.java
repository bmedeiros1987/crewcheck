package com.crewcheck.app;

import androidx.webkit.WebViewBuilder;
import com.crewcheck.app.CrewCheckMyCrewCareSessionFlow.Portal;

/** Debug source-set only. Verifica se o login oficial do iFlight funciona num WebView que se identifica como WebView. */
@WebViewBuilder.Experimental
public final class CrewCheckIFlightSessionTestActivity extends CrewCheckMyCrewCareSessionTestActivity {
    @Override Portal portal() { return Portal.IFLIGHT; }
}
