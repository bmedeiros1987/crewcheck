package com.crewcheck.app;

import static org.junit.Assert.*;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** The delivery class of the app with a real WebView, synthetic pages and synthetic files. */
@RunWith(AndroidJUnit4.class)
public class SharedPdfDeliveryEmulatorTest {
    private static final String OFFICIAL="https://crewcheck.online/",OTHER="https://example.com/";
    /** Takes a file as the CrewCheck page does: the event, or the one already waiting; each id once. Confirms only when told to. */
    private static final String PAGE="<script>window.taken=[];window.at='';function take(p){if(!p||taken.indexOf(p.shareId)>=0)return;taken.push(p.shareId);at=p.document;"
        +"AndroidCrewCheckNative.took(p.shareId,String(p.dataBase64.length));}"
        +"addEventListener('crewcheck:native-pdf',function(e){take(e.detail);});take(window.__crewcheckPendingNativePdf);"
        +"function confirmLast(){return AndroidCrewCheckNative.acknowledgeSharedPdf(taken[taken.length-1]);}</script>";
    private static final String HOSTILE="<script>window.leaked=0;addEventListener('crewcheck:native-pdf',function(){leaked++;});</script>";
    private final List<String> taken=new CopyOnWriteArrayList<>(),said=new CopyOnWriteArrayList<>();
    private BridgeQaActivity activity;private WebView web;private SharedPdfDelivery delivery;
    private volatile CountDownLatch finished=new CountDownLatch(1);

    public final class Bridge {
        @JavascriptInterface public void took(String id,String size){taken.add(id+":"+size);}
        @JavascriptInterface public boolean acknowledgeSharedPdf(String id){return delivery.acknowledge(id);}
        @JavascriptInterface public boolean takeSharedPdf(String id,String page){return delivery.take(id,page);}
        @JavascriptInterface public boolean returnSharedPdf(String id,String page){return delivery.giveBack(id,page);}
        @JavascriptInterface public void discardSharedPdfs(){delivery.discard();}
        @JavascriptInterface public boolean declineSharedPdf(String id,String page){return delivery.decline(id,page);}
    }
    @Before public void setup(){
        assertTrue(InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName().startsWith("com.crewcheck.app.bridgeqa"));
        activity=(BridgeQaActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(
            new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),BridgeQaActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        start(600_000,600_000);
    }
    @After public void close(){main(()->{delivery.abandon();web.destroy();activity.finish();});}

    @Test public void nothingIsConfirmedBeforeTheOfficialPageSaysSo() throws Exception {
        main(()->offer("escala.pdf",file(5000)));
        load(OFFICIAL);waitForTaken(1);
        main(()->delivery.pageReady());settle();
        assertEquals("one page gets the file once",1,taken.size());
        assertTrue(taken.get(0),taken.get(0).endsWith(":5000"));
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        for(String wrong:new String[]{"''","null","'share_other'"})assertEquals("false",js("AndroidCrewCheckNative.acknowledgeSharedPdf("+wrong+")"));
        settle();assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());assertFalse(delivery.pending());
        assertEquals("false",js("confirmLast()"));
        load(OFFICIAL);settle();
        assertEquals("a confirmed file is not delivered again",1,taken.size());assertEquals("[confirmed]",said.toString());
    }
    /** The page is another site when the file is sent: refused, not reported as received, then delivered once on return. */
    @Test public void aPageChangeKeepsTheFileForTheNextOfficialPage() throws Exception {
        load(OFFICIAL);load(OTHER);
        main(()->offer("escala.pdf",file(2_000_000)));settle();
        assertEquals("0",raw("leaked"));assertEquals("\"undefined\"",raw("typeof __crewcheckPendingNativePdf"));
        assertTrue(taken.toString(),taken.isEmpty());assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        load(OFFICIAL);waitForTaken(1);settle();
        assertEquals(1,taken.size());assertTrue(said.toString(),said.isEmpty());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
    }
    /** Navigation asked for in the same moment as the delivery, both ways. */
    @Test public void changingPageDuringTheDeliveryLosesNothing() throws Exception {
        for(int round=0;round<5;round++){
            taken.clear();said.clear();load(OFFICIAL);
            finished=new CountDownLatch(1);
            main(()->{offer("escala.pdf",file(2_000_000));web.loadUrl(OTHER);});
            assertTrue(finished.await(60,TimeUnit.SECONDS));settle();
            assertEquals("0",raw("leaked"));assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
            int before=taken.size();
            load(OFFICIAL);waitForTaken(before+1);
            assertEquals("the same file, with the same id",1,taken.stream().distinct().count());
            assertEquals("true",js("confirmLast()"));settle();
            assertEquals("[confirmed]",said.toString());assertFalse(delivery.pending());
        }
    }
    /** Cancelled or unreadable: let go without claiming success, and not sent again. A late answer does not touch a newer file. */
    @Test public void aFileThatWasNotImportedIsNeverReportedAsReceived() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("true",js("AndroidCrewCheckNative.declineSharedPdf(taken[0],at)"));settle();
        assertEquals("["+SharedPdfDelivery.NOT_IMPORTED+"]",said.toString());assertFalse(delivery.pending());
        load(OFFICIAL);settle();assertEquals(1,taken.size());
        assertEquals("a recreated screen finds nothing to read",Intent.ACTION_MAIN,source.getAction());
        main(()->{offer("primeira.pdf",file(10));offer("segunda.pdf",file(20));});
        waitForTaken(2);settle();
        assertEquals("the second file waits for the first",2,taken.size());assertTrue(taken.get(1),taken.get(1).endsWith(":10"));
        assertEquals("true",js("AndroidCrewCheckNative.declineSharedPdf(taken[0],at)"));waitForTaken(3);
        assertTrue(taken.get(2),taken.get(2).endsWith(":20"));
        assertEquals("false",js("AndroidCrewCheckNative.acknowledgeSharedPdf(taken[0])"));assertTrue(delivery.pending());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[]",remaining(SharedPdfDelivery.NOT_IMPORTED,SharedPdfDelivery.QUEUED,SharedPdfDelivery.NOT_IMPORTED,"confirmed"));assertFalse(delivery.pending());
    }
    /** Android opens a screen again with its first intent: rotated, or closed to free memory and perhaps in other hands. */
    @Test public void aReopenedScreenReadsOnlyAShareStillWaiting() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        Bundle waiting=new Bundle(),old=new Bundle(),odd=new Bundle();
        main(()->{delivery.save(waiting);delivery.pause();});
        assertTrue("the next screen speaks",said.isEmpty());assertFalse(delivery.pending());assertEquals(Intent.ACTION_SEND,source.getAction());
        assertEquals(Intent.ACTION_SEND,reopen(waiting,"escala.pdf",0));assertEquals("[]",remaining());
        // The time that is over, or a clock that was set back.
        for(Bundle late:new Bundle[]{old,odd}){
            late.putAll(waiting);
            for(String key:waiting.keySet())if(key.endsWith("until"))late.putLong(key,late==old?System.currentTimeMillis()-1:Long.MAX_VALUE);
            assertEquals(Intent.ACTION_MAIN,reopen(late,"escala.pdf",0));assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        }
        // Another file waited, not the one of the first intent.
        assertEquals(Intent.ACTION_MAIN,reopen(waiting,"primeira.pdf",0));assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(new Bundle(),"escala.pdf",0));
        assertEquals("a new share",Intent.ACTION_SEND,reopen(null,"escala.pdf",0));
        assertEquals("from the list of recent apps",Intent.ACTION_MAIN,reopen(null,"escala.pdf",Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));
        // Shared again and answered on another screen in the meantime.
        main(()->offer("escala.pdf",file(10)));waitForTaken(2);
        String id=taken.get(1).split(":")[0];
        main(()->{assertTrue(delivery.acknowledge(id));assertEquals("before anything else runs",Intent.ACTION_MAIN,source.getAction());});settle();
        assertEquals("[]",remaining("confirmed"));said.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(waiting,"escala.pdf",0));assertEquals("[]",remaining());
    }
    /** A picked file has no intent to be read from again; nor has a second share. */
    @Test public void whatAReopenedScreenCannotReadIsSaidToBeLost() throws Exception {
        Bundle picked=new Bundle(),two=new Bundle();
        main(()->{delivery.offer("escolhida.pdf",file(10),null);delivery.save(picked);delivery.pause();});
        assertEquals(Intent.ACTION_MAIN,reopen(picked,"antiga.pdf",0));assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        main(()->{offer("um.pdf",file(10));offer("dois.pdf",file(20));delivery.save(two);delivery.pause();});
        assertEquals(Intent.ACTION_SEND,reopen(two,"um.pdf",0));assertEquals("[]",remaining(SharedPdfDelivery.QUEUED,SharedPdfDelivery.LOST));said.clear();
        // Picked and answered after Android asked for what to keep.
        main(()->{delivery.offer("escolhida.pdf",file(30),null);delivery.save(picked);delivery.abandon();});
        assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(picked,"antiga.pdf",0));assertEquals("[]",remaining());
        // Two files from one address: the second was answered, the first still waits.
        main(()->{offer("igual.pdf",file(40));delivery.save(two);delivery.pause();offer("igual.pdf",file(41));delivery.abandon();});
        assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        assertEquals(Intent.ACTION_SEND,reopen(two,"igual.pdf",0));assertEquals("[]",remaining());
        // Shared twice and still waiting: the answer to the first intent is not an answer to the file.
        main(()->{offer("um.pdf",file(10));offer("um.pdf",file(10));delivery.save(two);delivery.pause();});
        assertEquals(Intent.ACTION_SEND,reopen(two,"um.pdf",0));assertEquals("[]",remaining());
        main(()->{offer("fechada.pdf",file(10));delivery.abandon();});
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());assertEquals(Intent.ACTION_MAIN,source.getAction());
    }
    private static Intent share(String name){return new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM,Uri.parse("content://synthetic/"+name));}
    private String reopen(Bundle saved,String name,int flags){
        Intent intent=share(name).addFlags(flags);main(()->delivery.reopen(intent,saved));return intent.getAction();
    }
    /** The page that took nothing, such as the login one, keeps no file for whoever signs in later. */
    @Test public void anUnansweredFileExpiresHereAndInThePage() throws Exception {
        main(()->web.destroy());start(600_000,2500);
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("\"object\"",js("typeof __crewcheckPendingNativePdf"));
        SystemClock.sleep(3500);
        assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());assertFalse(delivery.pending());
        load(OFFICIAL);settle();assertEquals(1,taken.size());
    }
    /** Under review for longer than its life: still waiting for the answer. A reload starts the wait again. */
    @Test public void aFileBeingImportedDoesNotExpire() throws Exception {
        main(()->web.destroy());start(1000,2500);
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));
        SystemClock.sleep(3500);
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        load(OFFICIAL);waitForTaken(2);
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
    }
    /** As the sign-in code of the site does it: the stored person changes, then the event. */
    @Test public void signingInKeepsTheFileAndLeavingDropsIt() throws Exception {
        for(String next:new String[]{"null","'{\"id\":\"other\"}'"}){
            said.clear();taken.clear();load(OFFICIAL);account("null");
            main(()->{offer("escala.pdf",file(10));offer("outra.pdf",file(20));});waitForTaken(1);
            js("dispatchEvent(new Event('crewcheck:auth-will-change'))");
            account("'{\"id\":\"Ana\"}'");account("'{\"id\":\"ana\",\"email\":\"Ana@example.com\"}'");account("'{\"email\":\"ana@example.com\"}'");account("'{\"id\":\"7\",\"email\":\"ana@example.com\"}'");settle();
            assertEquals("["+SharedPdfDelivery.QUEUED+"]",said.toString());assertTrue(delivery.pending());
            assertEquals("\"object\"",js("typeof __crewcheckPendingNativePdf"));
            account(next);settle();
            assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));
            assertEquals("["+SharedPdfDelivery.QUEUED+", "+SharedPdfDelivery.LOST+"]",said.toString());assertFalse(delivery.pending());
            load(OFFICIAL);settle();assertEquals(1,taken.size());
        }
    }
    private void account(String user) throws Exception {
        js("(localStorage.setItem('crewcheck_auth_user',"+user+"),dispatchEvent(new CustomEvent('crewcheck:auth-changed')))");
    }
    /** A share usually opens another screen: the first one lets the same file go, without a late "not imported". */
    @Test public void theSameFileOnAnotherScreenIsNotWaitedForTwice() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        String[] id={taken.get(0).split(":")[0]},page={js("at").replace("\"","")};SharedPdfDelivery first=delivery;List<String> other=new CopyOnWriteArrayList<>();
        main(()->{
            SharedPdfDelivery second=new SharedPdfDelivery(()->null,600_000,new SharedPdfDelivery.Listener(){
                @Override public void confirmed(){other.add("confirmed");}
                @Override public void problem(String message){other.add(message);}
            });
            second.offer("escala.pdf",file(10),null);
            assertFalse(first.pending());assertFalse("the first page may no longer import it",first.take(id[0],page[0]));assertTrue(second.pending());
            second.abandon();
        });
        settle();assertTrue(said.toString(),said.isEmpty());assertEquals("["+SharedPdfDelivery.LOST+"]",other.toString());
    }
    /** The first screen is importing it: the second says so and starts nothing, and a refusal of the first leaves nothing behind. */
    @Test public void aFileBeingImportedOnAnotherScreenIsNotStartedAgain() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));
        Intent again=new Intent(Intent.ACTION_SEND);List<String> other=new CopyOnWriteArrayList<>();
        main(()->{
            SharedPdfDelivery second=new SharedPdfDelivery(()->null,600_000,new SharedPdfDelivery.Listener(){
                @Override public void confirmed(){other.add("confirmed");}
                @Override public void problem(String message){other.add(message);}
            });
            second.offer("escala.pdf",file(10),again);assertFalse(second.pending());assertTrue(delivery.pending());second.abandon();
        });
        assertEquals("["+SharedPdfDelivery.IN_PROGRESS+"]",other.toString());assertEquals(Intent.ACTION_MAIN,again.getAction());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());assertEquals(1,taken.size());
    }
    /** The session ended during the import: the same page gets the file again, with a new wait, past the page's first limit too. */
    @Test public void aFileGivenBackIsSentAgain() throws Exception {
        main(()->web.destroy());start(600_000,7000);
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("not taken yet","false",js("AndroidCrewCheckNative.returnSharedPdf(taken[0],at)"));
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));
        SystemClock.sleep(4000);
        assertFalse(delivery.giveBack(taken.get(0).split(":")[0],"another page"));
        js("(delete window.__crewcheckPendingNativePdf,taken.length=0)");
        assertTrue(delivery.giveBack(taken.get(0).split(":")[0],js("at").replace("\"","")));waitForTaken(2);
        SystemClock.sleep(3500);
        assertEquals("the first limit does not drop the second copy","\"object\"",js("typeof __crewcheckPendingNativePdf"));
        assertTrue(said.toString(),said.isEmpty());assertEquals(1,taken.stream().distinct().count());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
    }
    /** An answer still on its way from the page before: it can no longer take or refuse the file, but a finished import counts. */
    @Test public void thePageLeftBehindCannotRefuseTheFileOfTheNext() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        String id=taken.get(0).split(":")[0],before=js("at").replace("\"","");
        assertTrue(delivery.take(id,before));
        load(OFFICIAL);waitForTaken(2);
        assertEquals("the same file, with the same id",1,taken.stream().distinct().count());
        assertFalse(delivery.take(id,before));assertFalse(delivery.decline(id,before));assertFalse(delivery.decline(id,null));settle();
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));
        assertTrue(delivery.acknowledge(id));settle();
        assertEquals("[confirmed]",said.toString());assertFalse(delivery.pending());
    }
    /** The timer stops while the phone sleeps, so an import can be over without having been let go. */
    @Test public void aFileSharedAgainAfterTheTimeIsOverIsANewImport() throws Exception {
        main(()->web.destroy());start(600_000,2500);
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);String page=js("at").replace("\"","");
        main(()->{
            assertTrue(delivery.take(taken.get(0).split(":")[0],page));SystemClock.sleep(7700);
            offer("escala.pdf",file(10));assertTrue(delivery.pending());assertEquals(Intent.ACTION_SEND,source.getAction());
        });
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());waitForTaken(2);
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("["+SharedPdfDelivery.LOST+", confirmed]",said.toString());
    }
    @Test public void extrasOfAnotherAppThatCannotBeReadDoNotCloseTheApp(){
        Intent odd=new Intent(Intent.ACTION_MAIN){@Override public <T extends android.os.Parcelable> T getParcelableExtra(String name){throw new android.os.BadParcelableException("synthetic");}};
        main(()->{delivery.reopen(odd,null);delivery.reopen(odd,new Bundle());});
        assertTrue(said.toString(),said.isEmpty());
    }
    /** The review was left open past the limit and then confirmed: the last word is that it was imported. */
    @Test public void aLateImportStillCorrectsTheMessage() throws Exception {
        main(()->web.destroy());start(600_000,700);
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));SystemClock.sleep(3000);
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("["+SharedPdfDelivery.LOST+", confirmed]",said.toString());assertEquals("false",js("confirmLast()"));
    }
    /** The page did not take it: sharing it again sends the same id again, and it is still one import. */
    @Test public void theSameFileSharedAgainIsOneImport() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);Intent first=source;
        js("(delete window.__crewcheckPendingNativePdf,taken.length=0)");
        main(()->offer("escala.pdf",file(5000)));waitForTaken(2);
        assertEquals(1,taken.stream().distinct().count());
        assertEquals(Intent.ACTION_MAIN,first.getAction());assertEquals(Intent.ACTION_SEND,source.getAction());
        assertEquals("true",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at)"));
        main(()->offer("escala.pdf",file(5000)));settle();
        assertEquals("["+SharedPdfDelivery.IN_PROGRESS+"]",said.toString());assertEquals(2,taken.size());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[]",remaining(SharedPdfDelivery.IN_PROGRESS,"confirmed"));assertFalse(delivery.pending());
        assertEquals(Intent.ACTION_MAIN,source.getAction());
    }
    @Test public void withoutConfirmationTheAppSaysSoOnceAndStillAcceptsIt() throws Exception {
        main(()->web.destroy());start(1500,600_000);
        load(OFFICIAL);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        SystemClock.sleep(3500);
        assertEquals("["+SharedPdfDelivery.NOT_CONFIRMED+"]",said.toString());assertTrue(delivery.pending());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[]",remaining(SharedPdfDelivery.NOT_CONFIRMED,"confirmed"));
        main(()->offer("outra.pdf",file(10)));main(()->delivery.abandon());
        assertEquals("[]",remaining(SharedPdfDelivery.NOT_CONFIRMED,"confirmed",SharedPdfDelivery.LOST));
    }
    @Test public void whenMemoryRunsOutTheAppSaysSoAndNeverClaimsSuccess() throws Exception {
        load(OFFICIAL);
        String data=file(24_000_000);List<byte[]> ballast=new ArrayList<>();
        try{while(true)ballast.add(new byte[4_000_000]);}catch(OutOfMemoryError full){for(int i=0;i<3&&!ballast.isEmpty();i++)ballast.remove(ballast.size()-1);}
        main(()->offer("grande.pdf",data));
        ballast.clear();System.gc();settle();
        assertEquals("["+SharedPdfDelivery.TOO_LARGE+"]",said.toString());
        assertFalse(delivery.pending());assertTrue(taken.toString(),taken.isEmpty());
        main(()->offer("menor.pdf",file(5000)));waitForTaken(1);
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[]",remaining(SharedPdfDelivery.TOO_LARGE,"confirmed"));
    }
    /** 35 MB as base64, the largest the app accepts: delivered and confirmed, or refused aloud. */
    @Test public void theLargestFileIsDeliveredOrRefusedAloud() throws Exception {
        load(OFFICIAL);
        main(()->offer("maior.pdf",file(48_000_000)));
        for(int i=0;i<150&&taken.isEmpty()&&said.isEmpty();i++)SystemClock.sleep(200);
        android.util.Log.i("SharedPdf","48000000 characters: taken "+taken+", said "+said+", limit "+Runtime.getRuntime().maxMemory()/1_000_000+" MB");
        if(taken.isEmpty())assertEquals("["+SharedPdfDelivery.TOO_LARGE+"]",said.toString());
        else{assertTrue(taken.get(0).endsWith(":48000000"));assertTrue(said.isEmpty());assertEquals("true",js("confirmLast()"));settle();assertEquals("[confirmed]",said.toString());}
        assertFalse(delivery.pending());
    }

    private void start(long patience,long life){
        main(()->{
            web=new CrewCheckGuardedWebView(activity);web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);
            web.addJavascriptInterface(new Bridge(),"AndroidCrewCheckNative");
            delivery=new SharedPdfDelivery(()->web,patience,life,new SharedPdfDelivery.Listener(){
                @Override public void confirmed(){said.add("confirmed");}
                @Override public void problem(String message){said.add(message);}
            });
            // As MainActivity does it.
            web.setWebViewClient(new WebViewClient(){
                @Override public void onPageStarted(WebView v,String at,android.graphics.Bitmap icon){delivery.pageStarted();}
                @Override public void onPageFinished(WebView v,String at){if(CrewCheckGuardedWebView.official(at))delivery.pageReady();finished.countDown();}
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    String page=!r.isForMainFrame()?"":r.getUrl().toString().startsWith(OFFICIAL)?PAGE:HOSTILE;
                    return new WebResourceResponse("text/html","utf-8",new ByteArrayInputStream(("<!doctype html>"+page).getBytes(StandardCharsets.UTF_8)));
                }
            });
            activity.setContentView(web);
        });
    }
    private void offer(String name,String data){source=share(name);delivery.offer(name,data,source);}
    private Intent source;
    private static String file(int size){return new String(new char[size]).replace('\0','a');}
    private String remaining(String... expected){List<String> left=new ArrayList<>(said);for(String one:expected)assertTrue(said.toString(),left.remove(one));return left.toString();}
    private void waitForTaken(int count){for(int i=0;i<100&&taken.size()<count;i++)SystemClock.sleep(200);assertTrue("taken "+taken,taken.size()>=count);}
    private static void settle(){SystemClock.sleep(700);}
    private void load(String url) throws Exception {
        finished=new CountDownLatch(1);main(()->web.loadUrl(url));assertTrue("page loaded",finished.await(60,TimeUnit.SECONDS));
    }
    private String js(String code) throws Exception {return answer(code,false);}
    /** Reads the page on screen even when it is not ours, around the guard. */
    private String raw(String code) throws Exception {return answer(code,true);}
    private String answer(String code,boolean anywhere) throws Exception {
        if(anywhere){
            AtomicReference<String> title=new AtomicReference<>();
            main(()->web.loadUrl("javascript:void(document.title='#'+("+code+"))"));
            for(int i=0;i<50;i++){main(()->title.set(web.getTitle()));if(title.get()!=null&&title.get().startsWith("#"))break;SystemClock.sleep(100);}
            String value=title.get()==null?"":title.get().substring(1);
            main(()->web.loadUrl("javascript:void(document.title='')"));SystemClock.sleep(200);
            return value.matches("\\d+")?value:"\""+value+"\"";
        }
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> out=new AtomicReference<>();
        main(()->web.evaluateJavascript(code,value->{out.set(value);done.countDown();}));
        assertTrue(done.await(60,TimeUnit.SECONDS));return out.get();
    }
    private static void main(Runnable work){InstrumentationRegistry.getInstrumentation().runOnMainSync(work);}
}
