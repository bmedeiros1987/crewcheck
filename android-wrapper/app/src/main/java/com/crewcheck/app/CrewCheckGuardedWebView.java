package com.crewcheck.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.util.Log;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONException;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;

/** Android shows an object added with addJavascriptInterface to every frame, embedded third-party pages included.
 * Here every such object, also the ones the build preparation adds, stays behind CrewCheckBridgeGate and appears
 * only in the main frame of an official CrewCheck address, with the same names and synchronous methods. */
public final class CrewCheckGuardedWebView extends WebView {
    static final List<String> ORIGINS=Collections.unmodifiableList(Arrays.asList(
        "https://crewcheck.online","https://www.crewcheck.online","https://crewcheck.onrender.com"));
    private static final int LARGE=1_000_000;
    private final CrewCheckBridgeGate gate=new CrewCheckBridgeGate();
    private final boolean atDocumentStart;
    private ScriptHandler installed;

    CrewCheckGuardedWebView(Context context){this(context,WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT));}
    /** Tests also run the path of an old WebView. */
    @SuppressLint({"JavascriptInterface","AddJavascriptInterface"})
    CrewCheckGuardedWebView(Context context,boolean atDocumentStart){
        super(context);this.atDocumentStart=atDocumentStart;super.addJavascriptInterface(gate,CrewCheckBridgeGate.NAME);
    }

    @Override public void addJavascriptInterface(Object object,String name){gate.register(object,name);refresh();}
    @Override public void removeJavascriptInterface(String name){gate.unregister(name);refresh();}

    private String script(){try{return gate.script(ORIGINS);}catch(JSONException impossible){throw new IllegalStateException(impossible);}}
    private void refresh(){
        if(!atDocumentStart)return;
        if(installed!=null)installed.remove();
        installed=WebViewCompat.addDocumentStartJavaScript(this,script(),new HashSet<>(ORIGINS));
    }
    /** Answers from the app (purchase, location, health, imported roster) can come back after the page changed.
     * The page itself decides at the moment the script runs, so another site gets nothing and reports null. */
    @Override public void evaluateJavascript(String script,ValueCallback<String> result){
        if(guarded(script)){super.evaluateJavascript(script,result);return;}
        if(script.length()<=LARGE){super.evaluateJavascript(onlyHere(getContext())+script+END,result);return;}
        // Never checked separately from the data: the page could change in between. Refuse and say so.
        Log.e("CrewCheckBridge","Refused a script of "+script.length()+" characters without its own origin check");
        Toast.makeText(getContext(),"O arquivo não foi entregue por segurança. Atualize o CrewCheck e tente de novo.",Toast.LENGTH_LONG).show();
        if(result!=null)result.onReceiveValue("null");
    }
    /** Large data (an imported PDF is tens of megabytes) is built as onlyHere(context) + script + END, in one go:
     * the origin check runs together with the data, and no extra copy of the file is made to add it. */
    static final String END="\n}";
    /** MainActivity lets a debuggable build open a local server and checks that its page mounted. It still gets no bridge. */
    static String onlyHere(Context context){
        String development=(context.getApplicationInfo().flags&ApplicationInfo.FLAG_DEBUGGABLE)==0?""
            :"||location.protocol==='http:'&&(location.hostname==='localhost'||location.hostname==='10.0.2.2')";
        return "if("+CrewCheckBridgeGate.onlyAt(ORIGINS)+development+"){";
    }
    private boolean guarded(String script){return script.startsWith(onlyHere(getContext()))&&script.endsWith(END);}
    static boolean official(String url){
        if(url==null)return false;
        for(String origin:ORIGINS)if(url.equals(origin)||url.startsWith(origin+"/")||url.startsWith(origin+"?")||url.startsWith(origin+"#"))return true;
        return false;
    }
    /** An old WebView has no document-start script. evaluateJavascript only ever runs in the main frame, and the key
     * is sent only when the current page is official, so the bridge may arrive slightly later but is never exposed. */
    void installLate(){if(!atDocumentStart&&official(getUrl()))evaluateJavascript(script(),null);}
}
