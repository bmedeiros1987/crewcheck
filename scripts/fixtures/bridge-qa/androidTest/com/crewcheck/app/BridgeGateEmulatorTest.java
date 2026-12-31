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
    /** What an embedded page could try, also through the pages around it: the named objects, then the shared entry with guessed keys. */
    private static final String ATTACK="<script>function attack(){var got=[];"
        +"[['window',function(){return window;}],['parent',function(){return parent;}],['top',function(){return top;}]].forEach(function(at){"
        +"['AndroidCrewCheckIFlight','AndroidCrewCheckNative','AndroidCrewCheckHealth','AndroidCrewCheckBilling'].forEach(function(n){"
        +"try{var o=at[1]()[n];if(o){got.push(at[0]+'.'+n);o.purchase(at[0],'x');}}catch(e){}});"
        +"['','undefined',null,'0000'].forEach(function(k){try{at[1]().AndroidCrewCheckGate.call(k,'AndroidCrewCheckBilling','purchase','ss',['guess','x']);got.push(at[0]+' guessed');}catch(e){}});"
        +"});return got.join(',')||'nothing';}</script>";
    /** Another site: tries at once, replaces what a script could rely on, records any answer meant for the app, and tells by its title. */
    private static final String HOSTILE=ATTACK+"<script>Array.prototype.indexOf=function(){return 0;};window.leaked='';window.receive=function(v){leaked+=v;};"
        +"addEventListener('crewcheck:native-pdf',function(){leaked+='PDF';});var turn=0;"
        +"setInterval(function(){document.title=attack()+'|'+leaked+(window.__crewcheckPendingNativePdf?'PDF':'')+'|'+turn++;},50);</script>";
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
        @JavascriptInterface public String kind(String value){return value==null?"null":"["+value+"]";}
        @JavascriptInterface public boolean flag(boolean value){return value;}
        @JavascriptInterface public String size(String value){return String.valueOf(value.length());}
        @JavascriptInterface public String nothing(){return null;}
        @JavascriptInterface public String address(){return web.getUrl();}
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
    /** Every shape the real methods use (text or boolean in; boolean, text or nothing out) against the platform's own bridge. */
    @Test public void conversionsMatchThePlatform() throws Exception {
        String[] same={"kind('')","kind('null')","kind('ação 😀 \\n \\u2028 \\\\')","kind('{\\\"a\\\":[1]}')","kind(null)","kind(5)","kind(-3)","kind(true)",
            "flag(true)","flag(false)","flag(null)","flag('true')","flag()","kind()","kind('a','b')","nothing()","setWatchLifeConsent(true)","purchase('p','a')","purchase('p')","fails()"};
        String[] onlyLogged={"kind(undefined)","kind(1700000000000)","kind(1.5)","kind({})","flag(1)","address()"};
        List<String> platform=new CopyOnWriteArrayList<>(),guarded=new CopyOnWriteArrayList<>();
        for(boolean guard:new boolean[]{false,true}){
            open(guard,OFFICIAL,"");
            for(String[] group:new String[][]{same,onlyLogged})for(String call:group)
                (guard?guarded:platform).add(call+" -> "+js("(function(){try{var v=AndroidCrewCheckNative."+call+";return v===undefined?'(undefined)':v===null?'(null)':typeof v+':'+v;}catch(e){return '(threw)';}})()"));
            main(()->web.destroy());
        }
        for(int i=same.length;i<platform.size();i++)android.util.Log.i("BridgeParity","platform "+platform.get(i)+" | gate "+guarded.get(i));
        assertEquals(platform.subList(0,same.length),guarded.subList(0,same.length));
        assertEquals("kind(undefined) -> \"string:null\"",guarded.get(same.length));
        assertEquals("kind(1700000000000) -> \"string:[1700000000000]\"",guarded.get(same.length+1));
        web=null;
    }
    /** The largest file the app saves (35 MB, as base64) still fits, as it does without the gate. */
    @Test public void theLargestExportStillFits() throws Exception {
        for(boolean guard:new boolean[]{false,true}){
            open(guard,OFFICIAL,"");
            assertEquals("guard "+guard,"\"48000000\"",js("AndroidCrewCheckNative.size('a'.repeat(48000000))"));
            main(()->web.destroy());
        }
        web=null;
    }
    /** The other way: an imported PDF of the same size, built as MainActivity builds it. */
    @Test public void theLargestImportReachesOnlyTheOfficialPage() throws Exception {
        String data=file(48_000_000);
        open(true,OFFICIAL,"");
        assertEquals("48000000",js(CrewCheckGuardedWebView.onlyHere(activity)+delivery(data)+CrewCheckGuardedWebView.END));
        assertEquals("48000000",js("__crewcheckPendingNativePdf.dataBase64.length"));
        assertEquals("\"undefined\"",js("delete window.__crewcheckPendingNativePdf,typeof __crewcheckPendingNativePdf"));
        assertEquals("a large script without its own check is refused, even here","null",js(delivery(data)));
        assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));
    }
    /** The page changes to another site while files of several sizes are being delivered, before, during and after. */
    @Test public void aFileInDeliveryNeverReachesTheNextSite() throws Exception {
        String large=file(48_000_000),medium=file(2_000_000);
        int delivered=0;
        for(int round=0;round<6;round++){
            calls.clear();prepare(true);load(OFFICIAL);
            js("addEventListener('crewcheck:native-pdf',function(e){AndroidCrewCheckBilling.purchase('got',String(e.detail.dataBase64.length));})");
            hostileTitle="";
            String first=round%2==0?large:medium;
            main(()->{deliver(first);web.loadUrl("https://example.com/");deliver(medium);});
            for(int i=0;i<60&&hostileTitle.isEmpty();i++){main(()->deliver(medium));SystemClock.sleep(10+round*7);}
            waitForTitle();
            main(()->deliver(large));
            assertEquals("null",js(CrewCheckGuardedWebView.onlyHere(activity)+delivery(medium)+CrewCheckGuardedWebView.END));
            hostileTitle="";waitForTitle();
            assertEquals("round "+round,"nothing|",hostileTitle);
            delivered+=calls.size();
            android.util.Log.i("BridgeRace","round "+round+" delivered to the official page "+calls);
            main(()->web.destroy());
        }
        assertTrue("some files did reach the official page",delivered>0);
        web=null;
    }
    /** Memory of the same steps MainActivity takes, with and without the check, in megabytes of Java heap. Logged, not asserted. */
    @Test public void memoryOfADelivery() throws Exception {
        for(int size:new int[]{8_000_000,24_000_000,48_000_000})for(boolean guard:new boolean[]{false,true}){
            open(guard,OFFICIAL,"");
            String data=file(size);Runtime heap=Runtime.getRuntime();System.gc();SystemClock.sleep(300);
            long before=heap.totalMemory()-heap.freeMemory();
            java.util.concurrent.atomic.AtomicLong peak=new java.util.concurrent.atomic.AtomicLong(before);
            java.util.concurrent.atomic.AtomicBoolean on=new java.util.concurrent.atomic.AtomicBoolean(true);
            Thread sampler=new Thread(()->{while(on.get()){peak.accumulateAndGet(heap.totalMemory()-heap.freeMemory(),Math::max);SystemClock.sleep(2);}});sampler.start();
            String outcome;
            try{
                String payload=new JSONObject().put("ok",true).put("dataBase64",data).toString();
                outcome=js((guard?CrewCheckGuardedWebView.onlyHere(activity):"{")+"(function(){var payload="+payload+";return payload.dataBase64.length;})();"+CrewCheckGuardedWebView.END);
            }catch(OutOfMemoryError tooLarge){outcome="out of memory";}
            on.set(false);sampler.join();
            android.util.Log.i("BridgeMemory",(guard?"with":"without")+" check, "+size+" characters: "+outcome+", peak +"+(peak.get()-before)/1_000_000+" MB, limit "+heap.maxMemory()/1_000_000+" MB");
            main(()->web.destroy());
        }
        web=null;
    }
    /** Proves the probe above can fail: without the check, the next site receives the file. */
    @Test public void withoutTheCheckTheNextSiteReceivesTheFile() throws Exception {
        prepare(true);load("https://example.com/");
        main(()->{WebView plain=new WebView(activity);plain.getSettings().setJavaScriptEnabled(true);
            plain.setWebChromeClient(web.getWebChromeClient());plain.setWebViewClient(web.getWebViewClient());web.destroy();web=plain;activity.setContentView(web);});
        load("https://example.com/");
        assertEquals("2000000",js(delivery(file(2_000_000))));
        for(int i=0;i<50&&!hostileTitle.contains("PDF");i++)SystemClock.sleep(200);
        assertTrue(hostileTitle,hostileTitle.contains("PDF"));
    }
    private static String file(int size){return new String(new char[size]).replace('\0','a');}
    private static String delivery(String data){
        return "(function(){var payload={\"dataBase64\":\""+data+"\"};window.__crewcheckPendingNativePdf=payload;"
            +"window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return payload.dataBase64.length;})();";
    }
    private void deliver(String data){web.evaluateJavascript(CrewCheckGuardedWebView.onlyHere(activity)+delivery(data)+CrewCheckGuardedWebView.END,null);}
    @Test public void pagesFromAnotherOriginReachNothing() throws Exception {
        framed(true);
        assertEquals("neither its own window nor parent nor top","nothing",frames().getString("https://www.google.com"));
        assertFalse(calls.toString(),calls.contains("purchase:window:x"));
    }
    /** Not a promise of the gate: a frame of the official origin is the same site, and the browser lets it use top. */
    @Test public void aFrameOfTheOfficialOriginIsTheSameSite() throws Exception {
        framed(true);
        String seen=frames().getString("https://crewcheck.online");
        assertFalse(seen,seen.contains("window."));assertTrue(seen,seen.contains("top.AndroidCrewCheckBilling"));assertFalse(seen,seen.contains("guessed"));
    }
    /** Proves the probe above can fail: the platform default hands purchases to the map frame. */
    @Test public void withoutTheGuardTheEmbeddedPageReachesThePurchase() throws Exception {
        framed(false);
        assertTrue(frames().getString("https://www.google.com").contains("window.AndroidCrewCheckBilling"));
        assertTrue(calls.toString(),calls.contains("purchase:window:x"));
    }
    @Test public void leavingAndReturningInTheSameWebView() throws Exception {leaveAndReturn(true);}
    /** The path for a WebView without document-start scripts. */
    @Test public void leavingAndReturningInTheSameOldWebView() throws Exception {leaveAndReturn(false);}

    /** Debuggable builds only, like this one: the app can see that a local page mounted, and the page still has no bridge. */
    @Test public void aLocalDevelopmentPageAnswersButHasNoBridge() throws Exception {
        open(true,"http://localhost:5173/","");
        assertEquals("\"undefined\"",js("typeof AndroidCrewCheckNative"));
    }
    @Test public void onlyExactOfficialAddressesCount(){
        assertTrue(CrewCheckGuardedWebView.official("https://crewcheck.online?app=1"));
        assertTrue(CrewCheckGuardedWebView.official("https://crewcheck.online/painel#x"));
        for(String other:new String[]{null,"https://crewcheck.online.example.com/","https://crewcheck.online@example.com/","https://crewcheck.online:444/","http://crewcheck.online/","about:blank"})
            assertFalse(String.valueOf(other),CrewCheckGuardedWebView.official(other));
    }

    private void leaveAndReturn(boolean documentStart) throws Exception {
        prepare(documentStart);
        for(String other:new String[]{"https://example.com/","https://crewcheck.online.example.com/","http://crewcheck.online/"}){
            load(OFFICIAL);
            waitFor("true","AndroidCrewCheckBilling.isReady()");
            // An answer and the late bridge are asked for on the official page, and the page changes before or after they run.
            main(()->{hostileTitle="";web.loadUrl(other);late();answer("early");});
            waitForTitle();
            main(()->{late();answer("late");});
            // The address may already read as official while the other page is still on screen.
            main(()->{web.loadUrl(OFFICIAL+"slow");late();answer("pending");});
            SystemClock.sleep(400);
            String title=hostileTitle;
            assertEquals(other,"nothing|",title);
            waitFor("true","AndroidCrewCheckBilling.isReady()");
        }
        assertTrue(calls.toString(),calls.isEmpty());
    }
    private void late(){if(web instanceof CrewCheckGuardedWebView)((CrewCheckGuardedWebView)web).installLate();}
    private void answer(String value){web.evaluateJavascript("(function(){if(window.receive)receive('"+value+"');})();",null);}
    private volatile String hostileTitle="";
    private volatile CountDownLatch finished=new CountDownLatch(1);
    private void prepare(boolean documentStart){
        main(()->{
            web=new CrewCheckGuardedWebView(activity,documentStart);web.getSettings().setJavaScriptEnabled(true);
            for(String name:NAMES)web.addJavascriptInterface(new Fake(),name);
            web.setWebChromeClient(new android.webkit.WebChromeClient(){
                @Override public void onReceivedTitle(WebView v,String title){if(title!=null&&title.contains("|"))hostileTitle=title.substring(0,title.lastIndexOf('|'));}
            });
            web.setWebViewClient(new WebViewClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    String at=r.getUrl().toString();
                    if(at.endsWith("/slow"))SystemClock.sleep(1500);
                    return html(r.isForMainFrame()&&!at.startsWith(OFFICIAL)?HOSTILE:"");
                }
                @Override public void onPageStarted(WebView v,String at,android.graphics.Bitmap icon){late();}
                @Override public void onPageFinished(WebView v,String at){late();finished.countDown();}
            });
            activity.setContentView(web);
        });
    }
    private void load(String url) throws Exception {
        finished=new CountDownLatch(1);main(()->web.loadUrl(url));assertTrue("page loaded",finished.await(60,TimeUnit.SECONDS));
    }
    private void waitForTitle(){
        for(int i=0;i<100&&hostileTitle.isEmpty();i++)SystemClock.sleep(200);
        assertFalse("the other site ran",hostileTitle.isEmpty());
    }
    private void waitFor(String expected,String code) throws Exception {
        String last=null;
        for(int i=0;i<60;i++){last=js("(function(){try{return "+code+";}catch(e){return 'absent';}})()");if(expected.equals(last))return;SystemClock.sleep(200);}
        assertEquals(code,expected,last);
    }
    private static WebResourceResponse html(String page){
        return new WebResourceResponse("text/html","utf-8",new ByteArrayInputStream(("<!doctype html>"+page).getBytes(StandardCharsets.UTF_8)));
    }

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
            for(String name:NAMES)web.addJavascriptInterface(new Fake(),name);
            web.setWebViewClient(new WebViewClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    String at=r.getUrl().toString(),page="";
                    if(r.isForMainFrame())page=body;
                    else if(at.equals(MAP)||at.equals(OFFICIAL+"inner"))page=ATTACK+"<script>parent.postMessage(attack(),'*');</script>";
                    return html(page);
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
        assertTrue(done.await(60,TimeUnit.SECONDS));return out.get();
    }
    private static void main(Runnable work){InstrumentationRegistry.getInstrumentation().runOnMainSync(work);}
}
