package com.crewcheck.app;

import static org.junit.Assert.*;
import android.content.Intent;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Real WebView with synthetic objects and pages: no store, portal, account or network. */
@RunWith(AndroidJUnit4.class)
public class BridgeGateEmulatorTest {
    private static final String OFFICIAL="https://crewcheck.online/", MAP="https://www.google.com/maps/embed";
    private static final String[] NAMES={"AndroidCrewCheckIFlight","AndroidCrewCheckNative","AndroidCrewCheckHealth","AndroidCrewCheckBilling"};
    /** What an embedded page could try: the named objects, then the shared entry with guessed keys. */
    private static final String ATTACK="<script>function attack(){var got=[];"
        +"['AndroidCrewCheckIFlight','AndroidCrewCheckNative','AndroidCrewCheckHealth','AndroidCrewCheckBilling'].forEach(function(n){try{if(window[n]){got.push(n);window[n].purchase('plan','x');}}catch(e){}});"
        +"var g=window.AndroidCrewCheckGate;['','undefined',null,'0000'].forEach(function(k){try{if(g){g.call(k,'AndroidCrewCheckBilling','purchase','[\"plan\",\"x\"]');got.push('called');}}catch(e){}});"
        +"return got.join(',')||'nothing';}</script>";
    private final List<String> calls=new CopyOnWriteArrayList<>();
    private BridgeQaActivity activity;private WebView web;

    /** Same signatures as the real bridges; records calls and does nothing. */
    public final class Fake {
        @JavascriptInterface public void purchase(String product,String account){calls.add("purchase:"+product+":"+account);}
        @JavascriptInterface public boolean isReady(){return true;}
        @JavascriptInterface public String permissionStatus(){return "{\"text\":\"ação \\\"ok\\\"\"}";}
        @JavascriptInterface public boolean setWatchLifeConsent(boolean on){calls.add("consent:"+on);return on;}
        @JavascriptInterface public String echo(String value){return value;}
        @JavascriptInterface public void fails(){throw new IllegalStateException("synthetic");}
        public void hidden(){calls.add("hidden");}
    }
    @Before public void setup(){
        assertTrue(InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName().startsWith("com.crewcheck.app.bridgeqa"));
        activity=(BridgeQaActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(
            new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),BridgeQaActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
    @After public void close(){main(()->{if(web!=null)web.destroy();activity.finish();});}

    @Test public void officialPageKeepsTheSameSynchronousMethodsFromItsFirstScript() throws Exception {
        open(true,OFFICIAL,"<script>window.early=typeof AndroidCrewCheckBilling.purchase;</script>");
        assertEquals("\"function\"",js("early"));
        assertEquals("true",js("AndroidCrewCheckBilling.isReady()"));
        assertEquals("\"ação \\\"ok\\\"\"",js("JSON.parse(AndroidCrewCheckNative.permissionStatus()).text"));
        assertEquals("true",js("AndroidCrewCheckNative.setWatchLifeConsent(true)"));
        assertEquals("true",js("AndroidCrewCheckBilling.purchase('plan','x')===undefined"));
        assertEquals("[consent:true, purchase:plan:x]",calls.toString());
        assertEquals("\"1700000000000\"",js("AndroidCrewCheckNative.echo(1700000000000)"));
        assertEquals("null",js("AndroidCrewCheckNative.echo(null)"));
        assertEquals("1500000",js("AndroidCrewCheckNative.echo('a'.repeat(1500000)).length"));
        assertEquals("\"undefined\"",js("typeof AndroidCrewCheckNative.hidden"));
        for(String broken:new String[]{"fails()","echo()","echo('a','b')"})
            assertEquals(broken,"\"threw\"",js("(function(){try{AndroidCrewCheckNative."+broken+";return 'ran';}catch(e){return 'threw';}})()"));
        for(String name:NAMES)assertEquals("\"object\"",js("typeof "+name));
    }
    @Test public void embeddedPagesReachNothing() throws Exception {
        framed(true);
        assertEquals("nothing",frames().getString("https://www.google.com"));
        assertEquals("even an official address only counts in the main frame","nothing",frames().getString("https://crewcheck.online"));
        assertTrue(calls.toString(),calls.isEmpty());
    }
    /** Proves the probe above can fail: the platform default hands purchases to the map frame. */
    @Test public void withoutTheGuardTheEmbeddedPageReachesThePurchase() throws Exception {
        framed(false);
        assertTrue(frames().getString("https://www.google.com").contains("AndroidCrewCheckBilling"));
        assertTrue(calls.toString(),calls.contains("purchase:plan:x"));
    }
    @Test public void anotherSiteInTheMainFrameReachesNothing() throws Exception {
        for(String other:new String[]{"https://example.com/","https://crewcheck.online.example.com/","http://crewcheck.online/"}){
            open(true,other,ATTACK);
            assertEquals(other,"\"nothing\"",js("attack()"));
            main(()->web.destroy());
        }
        web=null;assertTrue(calls.toString(),calls.isEmpty());
    }
    /** The path for a WebView without document-start scripts: same script, run in the main frame only. */
    @Test public void lateInstallationWorksOnlyOnTheOfficialPage() throws Exception {
        CrewCheckBridgeGate gate=new CrewCheckBridgeGate();gate.register(new Fake(),"AndroidCrewCheckBilling");
        String script=gate.script(CrewCheckGuardedWebView.ORIGINS);
        raw=gate;
        open(false,OFFICIAL,"");js(script);js(script);
        assertEquals("true",js("AndroidCrewCheckBilling.isReady()"));
        main(()->web.destroy());
        open(false,"https://example.com/","<script>Array.prototype.indexOf=function(){return 0;};</script>");js(script);
        assertEquals("\"undefined\"",js("typeof AndroidCrewCheckBilling"));
        assertTrue(CrewCheckGuardedWebView.official("https://crewcheck.online?app=1"));
        assertTrue(CrewCheckGuardedWebView.official("https://crewcheck.online/painel#x"));
        for(String other:new String[]{null,"https://crewcheck.online.example.com/","https://crewcheck.online@example.com/","https://crewcheck.online:444/","http://crewcheck.online/","about:blank"})
            assertFalse(String.valueOf(other),CrewCheckGuardedWebView.official(other));
    }
    private CrewCheckBridgeGate raw;

    private void framed(boolean guarded) throws Exception {
        open(guarded,OFFICIAL,"<script>window.seen={};addEventListener('message',function(e){seen[e.origin]=e.data;});</script>"
            +"<iframe src='"+MAP+"'></iframe><iframe src='"+OFFICIAL+"inner'></iframe>");
    }
    private JSONObject frames() throws Exception {
        JSONObject seen=new JSONObject();
        for(int i=0;i<40&&seen.length()<2;i++){seen=new JSONObject(js("seen"));SystemClock.sleep(250);}
        assertEquals(seen.toString(),2,seen.length());return seen;
    }
    private void open(boolean guarded,String url,String body) throws Exception {
        CountDownLatch loaded=new CountDownLatch(1);
        main(()->{
            web=guarded?new CrewCheckGuardedWebView(activity):new WebView(activity);web.getSettings().setJavaScriptEnabled(true);
            if(raw!=null)web.addJavascriptInterface(raw,CrewCheckBridgeGate.NAME);
            else for(String name:NAMES)web.addJavascriptInterface(new Fake(),name);
            web.setWebViewClient(new WebViewClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    String at=r.getUrl().toString(),page="";
                    if(r.isForMainFrame())page=body;
                    else if(at.equals(MAP)||at.equals(OFFICIAL+"inner"))page=ATTACK+"<script>parent.postMessage(attack(),'*');</script>";
                    return new WebResourceResponse("text/html","utf-8",new ByteArrayInputStream(("<!doctype html>"+page).getBytes(StandardCharsets.UTF_8)));
                }
                @Override public void onPageFinished(WebView v,String at){loaded.countDown();}
            });
            activity.setContentView(web);web.loadUrl(url);
        });
        assertTrue("page loaded",loaded.await(60,TimeUnit.SECONDS));
    }
    private String js(String code) throws Exception {
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> out=new AtomicReference<>();
        main(()->web.evaluateJavascript(code,value->{out.set(value);done.countDown();}));
        assertTrue(done.await(20,TimeUnit.SECONDS));return out.get();
    }
    private static void main(Runnable work){InstrumentationRegistry.getInstrumentation().runOnMainSync(work);}
}
