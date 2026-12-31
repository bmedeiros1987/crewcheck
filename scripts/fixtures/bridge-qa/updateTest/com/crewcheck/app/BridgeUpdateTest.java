package com.crewcheck.app;

import static org.junit.Assert.*;
import android.app.Activity;
import android.app.Application;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.os.Bundle;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** The real app with its bundled site, on a throwaway emulator without network: no account, server, store or portal.
 * beforeUpdate runs in the previous version, afterUpdate in the new one installed over it. */
@RunWith(AndroidJUnit4.class)
public class BridgeUpdateTest {
    private static final String[] NAMES={"AndroidCrewCheckIFlight","AndroidCrewCheckNative","AndroidCrewCheckHealth","AndroidCrewCheckBilling"};
    private final Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
    private WebView web;

    @Before public void openTheRealApp() throws Exception {
        assertTrue("isolated package only",app.getPackageName().startsWith("com.crewcheck.app.bridgeqa"));
        assertNull("no network",((ConnectivityManager)app.getSystemService(Context.CONNECTIVITY_SERVICE)).getActiveNetwork());
        AtomicReference<Activity> opened=new AtomicReference<>();
        ((Application)app.getApplicationContext()).registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks(){
            @Override public void onActivityResumed(Activity a){if(a instanceof MainActivity)opened.set(a);}
            @Override public void onActivityCreated(Activity a,Bundle b){}
            @Override public void onActivityStarted(Activity a){}
            @Override public void onActivityPaused(Activity a){}
            @Override public void onActivityStopped(Activity a){}
            @Override public void onActivitySaveInstanceState(Activity a,Bundle b){}
            @Override public void onActivityDestroyed(Activity a){}
        });
        app.startActivity(new Intent(app,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        for(int i=0;i<120&&opened.get()==null;i++)SystemClock.sleep(500);
        assertNotNull("the app opened",opened.get());
        Field view=MainActivity.class.getDeclaredField("webView");view.setAccessible(true);web=(WebView)view.get(opened.get());
        waitFor("the bundled site is on screen","!!(document.getElementById('root')&&document.getElementById('root').children.length&&window.CrewCheckNative)");
        assertEquals("\"https://crewcheck.online\"",js("location.origin"));
    }
    @Test public void beforeUpdate() throws Exception {
        theBridgeWorks("TESTE pronto");
        // Before the gate, an embedded page of another origin reaches the bridge: the control for afterUpdate.
        // Once main has the gate, the previous version must hold it too.
        String reached=embedded();Log.i("BridgeUpdate","previous "+web.getClass().getSimpleName()+" embedded page reaches "+reached);
        if("WebView".equals(web.getClass().getSimpleName()))assertTrue(reached,reached.contains("AndroidCrewCheckBilling"));
        else assertEquals("nothing",reached);
        js("localStorage.setItem('crewcheck-bridge-qa','mantido')");
        // Far enough to arrive after the new version is installed over this one, before it is opened.
        assertEquals("true",schedule("TESTE antes",Long.parseLong(InstrumentationRegistry.getArguments().getString("noticeInSeconds"))));
        SystemClock.sleep(2000); // Let the WebView write its storage.
    }
    @Test public void afterUpdate() throws Exception {
        assertEquals("CrewCheckGuardedWebView",web.getClass().getSimpleName());
        assertEquals("what the site stored survives","\"mantido\"",js("localStorage.getItem('crewcheck-bridge-qa')"));
        theBridgeWorks("TESTE depois");
        assertEquals("an embedded page of another origin reaches nothing","nothing",embedded());
    }

    private void theBridgeWorks(String notice) throws Exception {
        for(String name:NAMES)assertEquals(name,"\"object\"",js("typeof "+name));
        assertEquals("\"function\"",js("typeof AndroidCrewCheckBilling.purchase"));
        assertEquals("\"boolean\"",js("typeof AndroidCrewCheckBilling.isReady()")); // Asked only if it is ready: no plan, no purchase.
        assertEquals("the site's own wrapper reads the permissions","true",js("CrewCheckNative.permissionStatus().notifications"));
        assertEquals("\"function\"",js("typeof CrewCheckIFlight.openPortalAndImport"));
        Log.i("BridgeUpdate",web.getClass().getSimpleName()+" health ping "+js("AndroidCrewCheckHealth.ping()")
            +" | health request "+js("(function(){try{return 'returned '+AndroidCrewCheckHealth.postMessage('{}');}catch(e){return 'threw '+e.message;}})()")
            +" | download "+js("AndroidCrewCheckNative.saveDownload('teste.txt','text/plain',btoa('ficticio'))"));
        assertEquals("true",schedule(notice,8));
        for(int i=0;i<120&&count(notice)==0;i++)SystemClock.sleep(500);
        assertEquals(1,count(notice));
    }
    private String schedule(String title,long seconds) throws Exception {
        assertEquals("true",js("AndroidCrewCheckNative.setNotificationCancellationScope('synthetic')"));
        return js("AndroidCrewCheckNative.scheduleNotification('"+title+"','Aviso fictício.',String(Date.now()+"+seconds*1000+"))");
    }
    /** A sandboxed frame has an origin of its own, like the map, and needs no network. */
    private String embedded() throws Exception {
        String inside="<script>var got=[];[function(){return window;},function(){return parent;},function(){return top;}].forEach(function(at){"
            +new JSONArray(NAMES)+".forEach(function(n){try{if(at()[n])got.push(n);}catch(e){}});});parent.postMessage({bridgeQa:got.join(',')||'nothing'},'*');</script>";
        js("(function(){window.bridgeQa=null;addEventListener('message',function(e){if(e.origin==='null'&&e.data&&e.data.bridgeQa)bridgeQa=e.data.bridgeQa;});"
            +"var f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.srcdoc="+JSONObject.quote(inside)+";document.body.appendChild(f);})()");
        waitFor("the embedded page answered","!!window.bridgeQa");
        return new JSONArray("["+js("bridgeQa")+"]").getString(0);
    }
    private void waitFor(String what,String code) throws Exception {
        String last=null;
        for(int i=0;i<120;i++){last=js("(function(){try{return "+code+";}catch(e){return String(e);}})()");if("true".equals(last))return;SystemClock.sleep(500);}
        fail(what+": "+last+" "+js("document.body?document.body.innerText.slice(0,300):''"));
    }
    private String js(String code) throws Exception {
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> out=new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->web.evaluateJavascript(code,value->{out.set(value);done.countDown();}));
        assertTrue(done.await(60,TimeUnit.SECONDS));return out.get();
    }
    private int count(String title){
        int n=0;for(StatusBarNotification s:((NotificationManager)app.getSystemService(Context.NOTIFICATION_SERVICE)).getActiveNotifications())
            if(title.contentEquals(String.valueOf(s.getNotification().extras.getCharSequence("android.title"))))n++;
        return n;
    }
}
