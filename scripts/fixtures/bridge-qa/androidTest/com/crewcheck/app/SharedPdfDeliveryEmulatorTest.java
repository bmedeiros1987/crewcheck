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
    private static final String PAGE="<script>window.taken=[];window.at='';window.offer='';window.receipt='';window.seen=[];function take(p){if(!p)return;seen.push(JSON.stringify(p));at=p.document;offer=p.offer;"
        +"if(taken.indexOf(p.shareId)>=0)return;taken.push(p.shareId);receipt='';AndroidCrewCheckNative.took(p.shareId,p.offer);}"
        +"addEventListener('crewcheck:native-pdf',function(e){take(e.detail);});take(window.__crewcheckPendingNativePdf);"
        +"function last(){return taken[taken.length-1];}"
        +"function begin(account,no){window.who=account||'Ana';receipt=AndroidCrewCheckNative.takeSharedPdf(last(),at,offer,who,!no);return receipt!=='';}"
        +"function piece(from){return AndroidCrewCheckNative.readSharedPdf(last(),receipt,at,String(from));}"
        +"function size(){var n=0,p;while((p=piece(n))!=='')n+=p.length;return n;}"
        +"function name(){return AndroidCrewCheckNative.describeSharedPdf(last(),receipt,at);}"
        +"function confirmLast(){return (receipt!==''||begin())&&AndroidCrewCheckNative.confirmSharedPdf(last(),receipt,at,who,'stored');}</script>";
    private static final String HOSTILE="<script>window.leaked=0;addEventListener('crewcheck:native-pdf',function(){leaked++;});</script>";
    private final List<String> taken=new CopyOnWriteArrayList<>(),said=new CopyOnWriteArrayList<>();
    private BridgeQaActivity activity;private WebView web;private SharedPdfDelivery delivery;
    private volatile CountDownLatch finished=new CountDownLatch(1);

    public final class Bridge {
        @JavascriptInterface public void took(String id,String offer){taken.add(id);}
        @JavascriptInterface public boolean confirmSharedPdf(String id,String receipt,String page,String account,String commit){return delivery.acknowledge(id,receipt,page,account,commit);}
        @JavascriptInterface public String ownSharedPdf(String id,String page,String offer,String account){return delivery.own(id,page,offer,account);}
        @JavascriptInterface public boolean sessionSharedPdfs(String page,String account){return delivery.session(page,account);}
        @JavascriptInterface public String takeSharedPdf(String id,String page,String offer,String account,boolean agreed){return delivery.take(id,page,offer,account,agreed);}
        @JavascriptInterface public boolean holdSharedPdf(String id,String page,String offer){return delivery.hold(id,page,offer);}
        @JavascriptInterface public String describeSharedPdf(String id,String receipt,String page){return delivery.describe(id,receipt,page);}
        @JavascriptInterface public String readSharedPdf(String id,String receipt,String page,String from){return delivery.read(id,receipt,page,from);}
        @JavascriptInterface public boolean renewSharedPdfs(String page){return delivery.renew(page);}
        @JavascriptInterface public boolean returnSharedPdf(String id,String receipt){return delivery.giveBack(id,receipt);}
        @JavascriptInterface public boolean discardSharedPdfs(String page){return delivery.discard(page);}
        @JavascriptInterface public boolean declineSharedPdf(String id,String proof){return delivery.decline(id,proof);}
    }
    @Before public void setup(){
        assertTrue(InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName().startsWith("com.crewcheck.app.bridgeqa"));
        activity=(BridgeQaActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(
            new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),BridgeQaActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        activity.getSharedPreferences("shared_pdf_settled",0).edit().clear().commit();
        start(600_000,600_000);
    }
    @After public void close(){main(()->{delivery.abandon();web.destroy();activity.finish();});}

    @Test public void nothingIsConfirmedBeforeTheOfficialPageSaysSo() throws Exception {
        main(()->offer("escala.pdf",file(5000)));
        load(OFFICIAL);waitForTaken(1);
        main(()->delivery.pageReady());settle();
        assertEquals("one page gets the file once",1,taken.size());
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        for(String wrong:new String[]{"taken[0],''","taken[0],null","taken[0],'other'","taken[0],offer","'share_other',offer"})assertEquals("false",js("AndroidCrewCheckNative.confirmSharedPdf("+wrong+",at,'Ana','stored')"));
        assertEquals("true",js("begin()"));assertEquals("one import at a time","false",js("(function(){var mine=receipt,again=begin();receipt=mine;return again;})()"));
        assertEquals("the receipt is of one file","false",js("AndroidCrewCheckNative.confirmSharedPdf('share_other',receipt,at,'Ana','stored')"));
        for(String wrong:new String[]{"'99','Ana','stored'","at,'other','stored'","at,null,'stored'","at,'Ana',''","at,'Ana',null"})
            assertEquals("page, account and stored roster too","false",js("AndroidCrewCheckNative.confirmSharedPdf(taken[0],receipt,"+wrong+")"));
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
        assertEquals("true",js("AndroidCrewCheckNative.declineSharedPdf(taken[0],offer)"));settle();
        assertEquals("["+SharedPdfDelivery.NOT_IMPORTED+"]",said.toString());assertFalse(delivery.pending());
        load(OFFICIAL);settle();assertEquals(1,taken.size());
        assertEquals("a recreated screen finds nothing to read",Intent.ACTION_MAIN,source.getAction());
        main(()->{offer("primeira.pdf",file(10));offer("segunda.pdf",file(20));});
        waitForTaken(2);settle();
        assertEquals("the second file waits for the first",2,taken.size());
        assertEquals("true",js("begin()"));assertEquals("10",js("size()"));assertEquals("taken: only its receipt answers","false",js("AndroidCrewCheckNative.declineSharedPdf(taken[0],offer)"));
        assertEquals("true",js("(window.old=receipt,AndroidCrewCheckNative.declineSharedPdf(taken[0],receipt))"));waitForTaken(3);
        assertEquals("the receipt of the first file, for the second","false",js("AndroidCrewCheckNative.confirmSharedPdf(taken[2],old,at,'Ana','stored')"));
        assertEquals("true",js("begin()"));assertEquals("20",js("size()"));
        assertEquals("false",js("AndroidCrewCheckNative.confirmSharedPdf(taken[1],old,at,'Ana','stored')"));assertTrue(delivery.pending());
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
        String id=taken.get(1).split(":")[0],page=js("at").replace("\"",""),offer=js("offer").replace("\"","");
        main(()->{assertTrue(delivery.acknowledge(id,delivery.take(id,page,offer,"Ana",true),page,"Ana","stored"));assertEquals("before anything else runs",Intent.ACTION_MAIN,source.getAction());});settle();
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
    /** Another import is open in the page, or there is no connection: the wait goes on, without the notice to sign in, but not forever. */
    @Test public void aPageThatCannotBeginYetKeepsTheFileWithinALimit() throws Exception {
        main(()->web.destroy());start(3000,4000);
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        for(String wrong:new String[]{"'other',at,offer","taken[0],'99',offer","taken[0],at,'other'"})assertEquals("false",js("AndroidCrewCheckNative.holdSharedPdf("+wrong+")"));
        for(int i=0;i<3;i++){assertEquals("true",js("AndroidCrewCheckNative.holdSharedPdf(taken[0],at,offer)"));SystemClock.sleep(2500);}
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        for(int i=0;i<4;i++){js("AndroidCrewCheckNative.holdSharedPdf(taken[0],at,offer)");SystemClock.sleep(2000);}
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());assertFalse(delivery.pending());
    }
    /** Under review for longer than its life: still waiting for the answer. A reload starts the wait again. */
    @Test public void aFileBeingImportedDoesNotExpire() throws Exception {
        main(()->web.destroy());start(1000,2500);
        load(OFFICIAL);stored(ANA,null);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("true",js("begin()"));
        SystemClock.sleep(3500);
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        load(OFFICIAL);waitForTaken(2);
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
    }
    /** As the sign-in code of the site does it: the stored person changes, then the event. */
    @Test public void signingInKeepsTheFileAndLeavingDropsIt() throws Exception {
        for(String next:new String[]{"null","'{\"id\":\"other\"}'","'{\"id\":\"new\",\"email\":\"ana@example.com\"}'","'{\"email\":\"ana@example.com\"}'"}){
            said.clear();taken.clear();load(OFFICIAL);account("null");
            main(()->{offer("escala.pdf",file(10));offer("outra.pdf",file(20));});waitForTaken(1);
            js("dispatchEvent(new Event('crewcheck:auth-will-change'))");
            account(ANA);account("'{\"id\":\"Ana\",\"email\":\"other@example.com\"}'");settle();
            assertEquals("["+SharedPdfDelivery.QUEUED+"]",said.toString());assertTrue(delivery.pending());
            assertEquals("\"object\"",js("typeof __crewcheckPendingNativePdf"));
            account(next);settle();
            assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));
            assertEquals("["+SharedPdfDelivery.QUEUED+", "+SharedPdfDelivery.LOST+"]",said.toString());assertFalse(delivery.pending());
            load(OFFICIAL);settle();assertEquals(1,taken.size());
        }
    }
    /** The share opened the app: somebody else may have signed in while the page loaded, and nothing tells. */
    @Test public void aFileSharedBeforeAnyPageWasReadyAsksThePerson() throws Exception {
        enter(ANA);load(OTHER);
        main(()->offer("escala.pdf",file(10)));load(OFFICIAL);waitForTaken(1);
        assertEquals("true",ask());assertEquals("false",js("begin('Ana',true)"));assertTrue(delivery.pending());
        load(OFFICIAL);settle();assertEquals("still, on the next page","true",ask());
        assertEquals("true",js("begin()"));assertEquals("10",js("size()"));
        stored("'null'",null);
    }
    /** Files wait in memory, so there is a limit; the same one again is not another. */
    @Test public void tooManyFilesAreRefusedAloud() throws Exception {
        load(OFFICIAL);main(()->{offer("escala.pdf",file(20_000_000));offer("outra.pdf",file(20_000_001));offer("demais.pdf",file(20_000_002));});waitForTaken(1);
        assertEquals("["+SharedPdfDelivery.QUEUED+", "+SharedPdfDelivery.FULL+"]",said.toString());assertEquals(Intent.ACTION_MAIN,source.getAction());
        main(()->offer("escala.pdf",file(20_000_000)));assertEquals(2,said.size());
        assertEquals("true",js("confirmLast()"));waitForTaken(2);assertEquals("true",js("begin()"));assertEquals("20000001",js("size()"));
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[]",remaining(SharedPdfDelivery.QUEUED,SharedPdfDelivery.FULL,"confirmed","confirmed"));assertFalse(delivery.pending());
    }
    /** The account changed while the page was reloading: the file behind is not offered to the new person as theirs. */
    @Test public void whatWaitsBehindDoesNotPassToAnotherAccount() throws Exception {
        enter(ANA);main(()->{offer("escala.pdf",file(10));offer("outra.pdf",file(20));});waitForTaken(1);said.clear();
        stored("'{\"id\":\"other\"}'","synthetic");load(OFFICIAL);settle();
        assertEquals(1,taken.size());assertFalse(delivery.pending());assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());
        // The first was answered, and only then the account changed: the second was Ana's too.
        said.clear();enter(ANA);main(()->{offer("escala.pdf",file(10));offer("outra.pdf",file(20));});waitForTaken(2);
        String id=taken.get(1).split(":")[0],page=js("at").replace("\"",""),offer=js("offer").replace("\"","");stored("'{\"id\":\"other\"}'","synthetic");
        finished=new CountDownLatch(1);
        main(()->{String receipt=delivery.take(id,page,offer,"Ana",false);web.loadUrl(OFFICIAL);delivery.pageStarted();assertTrue(delivery.acknowledge(id,receipt,page,"Ana","stored"));});
        assertTrue(finished.await(60,TimeUnit.SECONDS));settle();
        assertEquals(2,taken.size());assertFalse(delivery.pending());assertTrue(said.toString(),said.contains(SharedPdfDelivery.LOST));stored("'null'",null);
    }
    /** The app fell over while the file waited, and nothing was saved: opened again, it says so, once. */
    @Test public void aFileLostWithTheAppIsSaidToBeLost() throws Exception {
        load(OFFICIAL);main(()->offer("queda.pdf",file(10)));waitForTaken(1);main(()->delivery.pause());said.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(null,"queda.pdf",Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(null,"queda.pdf",Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));assertEquals("[]",remaining());
        main(()->offer("queda.pdf",file(10)));waitForTaken(2);assertEquals("true",js("confirmLast()"));settle();said.clear();
        main(()->{delivery.reopen(new Intent(Intent.ACTION_MAIN),null);});assertEquals("answered: nothing to say","[]",remaining());
        // From the icon, for a shared file and for one picked in the app; shared again, it is not lost.
        for(boolean picked:new boolean[]{false,true}){
            main(()->{if(picked)delivery.offer("escolhida.pdf",file(20),null);else offer("queda.pdf",file(10));delivery.pause();});said.clear();
            main(()->delivery.reopen(new Intent(Intent.ACTION_MAIN),null));assertEquals("[]",remaining(SharedPdfDelivery.LOST));said.clear();
        }
        main(()->{offer("queda.pdf",file(10));delivery.pause();});said.clear();
        assertEquals(Intent.ACTION_SEND,reopen(null,"queda.pdf",0));assertEquals("[]",remaining());
        assertEquals(Intent.ACTION_MAIN,reopen(null,"queda.pdf",Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));assertEquals("said or read already","[]",remaining());
    }
    /** Answered after Android asked what to keep, and then the whole app was closed: only the phone remembers. */
    @Test public void anAnswerSurvivesTheEndOfTheApp() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        Bundle saved=new Bundle();main(()->delivery.save(saved));
        assertEquals("true",js("confirmLast()"));settle();said.clear();
        SharedPdfDelivery.SETTLED.clear();
        assertEquals(Intent.ACTION_MAIN,reopen(saved,"escala.pdf",0));assertEquals("[]",remaining());
        // Android may keep a screen for days; the answer is remembered as long.
        android.content.SharedPreferences kept=activity.getSharedPreferences("shared_pdf_settled",0);
        for(java.util.Map.Entry<String,?> one:kept.getAll().entrySet())kept.edit().putLong(one.getKey(),(Long)one.getValue()-3*24*3_600_000L).commit();
        for(String key:saved.keySet())if(key.endsWith("until"))saved.putLong(key,System.currentTimeMillis()-3*24*3_600_000L);
        assertEquals(Intent.ACTION_MAIN,reopen(saved,"escala.pdf",0));assertEquals("[]",remaining());
        main(()->{offer("escala.pdf",file(10));delivery.save(saved);});waitForTaken(2);SharedPdfDelivery.SETTLED.clear();
        assertEquals("shared again: waiting again",Intent.ACTION_SEND,reopen(saved,"escala.pdf",0));
    }
    /** Two different files on two screens: the second import waits, or it would cancel the review of the first. */
    @Test public void onlyOneScreenImportsAtATime() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);assertEquals("true",js("begin()"));
        List<String> other=new CopyOnWriteArrayList<>();
        WebView[] web2={null};String[] given={null};SharedPdfDelivery[] second={null};
        main(()->{
            web2[0]=new CrewCheckGuardedWebView(activity);web2[0].getSettings().setJavaScriptEnabled(true);web2[0].getSettings().setDomStorageEnabled(true);
            second[0]=new SharedPdfDelivery(()->web2[0],2500,3500,new SharedPdfDelivery.Listener(){
                @Override public void confirmed(){other.add("confirmed");}
                @Override public void problem(String message){other.add(message);}
            });
            web2[0].addJavascriptInterface(new Object(){
                @JavascriptInterface public void took(String id,String offer){other.add(id);given[0]=offer;}
                @JavascriptInterface public String ownSharedPdf(String id,String at,String offer,String account){return second[0].own(id,at,offer,account);}
            },"AndroidCrewCheckNative");
            web2[0].setWebViewClient(new WebViewClient(){
                @Override public void onPageFinished(WebView v,String at){second[0].pageReady();}
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    return new WebResourceResponse("text/html","utf-8",new ByteArrayInputStream(("<!doctype html>"+PAGE).getBytes(StandardCharsets.UTF_8)));
                }
            });
            second[0].offer("outra.pdf",file(20),null);web2[0].loadUrl(OFFICIAL);
        });
        for(int i=0;i<100&&other.isEmpty();i++)SystemClock.sleep(200);
        String id=other.get(0);
        for(int i=0;i<8;i++){assertEquals(SharedPdfDelivery.WAIT,second[0].take(id,"0",given[0],"Ana",true));SystemClock.sleep(1500);}
        assertTrue("nor does its limit",second[0].hold(id,"0",given[0]));SystemClock.sleep(1000);assertTrue("its time does not run meanwhile",second[0].pending());assertEquals("["+id+", "+SharedPdfDelivery.ELSEWHERE+"]",other.toString());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
        String receipt=second[0].take(id,"0",given[0],"Ana",true);assertTrue(receipt,receipt.length()>10);
        assertTrue(second[0].acknowledge(id,receipt,"0","Ana","stored"));settle();assertEquals("["+id+", "+SharedPdfDelivery.ELSEWHERE+", confirmed]",other.toString());
        main(()->{second[0].abandon();web2[0].destroy();});
    }
    private static final String ANA="'{\"id\":\"Ana\",\"email\":\"ana@example.com\"}'";
    /** What the site stores, without telling the page, as another tab or a reload would find it. */
    private void stored(String user,String token) throws Exception {
        js("(localStorage.setItem('crewcheck_auth_user',"+user+"),"+(token==null?"localStorage.removeItem('crewcheck_auth_token')":"localStorage.setItem('crewcheck_auth_token','"+token+"')")+")");
    }
    /** Signed in, on a page that has already told the app so. */
    private void enter(String user) throws Exception {load(OFFICIAL);stored(user,"synthetic");load(OFFICIAL);js("1");}
    /** Somebody else signed in between the share and the first script of the page: whoever is there by then is not taken for
     * the one who shared it. */
    @Test public void theAccountFoundAtDeliveryIsNeverTheOwner() throws Exception {
        String other="'{\"id\":\"other\"}'";
        // The page was not ready at the time of the share.
        enter(ANA);main(()->{delivery.pageStarted();offer("escala.pdf",file(10));});
        SystemClock.sleep(1500);stored(other,"synthetic");main(()->delivery.pageReady());waitForTaken(1);
        assertEquals("true",ask());assertEquals("false",js("begin('other',true)"));assertEquals("0",js("size()"));assertTrue(delivery.pending());
        load(OFFICIAL);waitForTaken(2);assertEquals("nor on the next page","true",ask());
        assertEquals("true",js("AndroidCrewCheckNative.declineSharedPdf(taken[0],offer)"));settle();
        // Known to be Ana's, and the other one is here before the first script runs.
        said.clear();taken.clear();enter(ANA);
        main(()->{web.evaluateJavascript("localStorage.setItem('crewcheck_auth_user',"+other+")",null);offer("escala.pdf",file(10));});settle();
        assertTrue(taken.toString(),taken.isEmpty());assertFalse(delivery.pending());assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());
        // The page has not told its session yet.
        said.clear();enter(ANA);main(()->{delivery.pageStarted();delivery.pageReady();offer("escala.pdf",file(10));});waitForTaken(1);
        assertEquals("true",ask());stored("'null'",null);
    }
    /** Nothing waits for its turn: when the page is told that it was let go, no receipt and no offer answers any more. */
    @Test public void leavingEndsReceiptsAtOnce() throws Exception {
        for(boolean begun:new boolean[]{true,false}){
            said.clear();taken.clear();enter(ANA);main(()->{offer("escala.pdf",file(10));offer("outra.pdf",file(20));});waitForTaken(1);
            if(begun){assertEquals("true",js("begin('Ana',true)"));assertEquals("10",js("size()"));}
            String id=taken.get(0),page=js("at").replace("\"",""),offer=js("offer").replace("\"",""),receipt=js("receipt").replace("\"","");
            main(()->{
                assertTrue(delivery.discard(page));assertFalse(delivery.pending());
                assertEquals("","",delivery.read(id,receipt,page,"0")+delivery.describe(id,receipt,page)+delivery.take(id,page,offer,"Ana",true));
                assertFalse(delivery.acknowledge(id,receipt,page,"Ana","stored"));
            });settle();
            assertTrue(said.toString(),said.contains(SharedPdfDelivery.LOST)&&!said.contains("confirmed"));
            load(OFFICIAL);settle();assertEquals(1,taken.size());
        }
        stored("'null'",null);
    }
    /** The timer has not run yet, and the time is over. */
    @Test public void nothingIsReadAfterTheTimeEvenIfTheTimerIsLate() throws Exception {
        main(()->web.destroy());start(600_000,2500);
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);String page=js("at").replace("\"",""),offer=js("offer").replace("\"",""),id=taken.get(0);
        main(()->{
            String receipt=delivery.take(id,page,offer,"Ana",true);assertEquals("aaaaaaaaaa",delivery.read(id,receipt,page,"0"));
            SystemClock.sleep(7700);assertTrue("the timer waits for this",delivery.pending());
            assertEquals("",delivery.read(id,receipt,page,"0")+delivery.describe(id,receipt,page));
        });
    }
    /** Whether the page must ask the person; whose the file is, it is not told. */
    private String ask() throws Exception {return js("__crewcheckPendingNativePdf.ask");}
    /** Shared by a signed-in person: theirs on every later page, by id. A person made again with the same e-mail is another one. */
    @Test public void aFileStaysWithTheAccountThatGotIt() throws Exception {
        for(String next:new String[]{"'{\"id\":\"other\"}'","'{\"id\":\"new\",\"email\":\"ana@example.com\"}'","'null'"}){
            said.clear();taken.clear();enter(ANA);
            main(()->offer("escala.pdf",file(10)));waitForTaken(1);assertEquals("false",ask());
            stored(ANA,null);load(OFFICIAL);waitForTaken(2);assertEquals("an expired session keeps it","false",ask());
            stored(next,"synthetic");load(OFFICIAL);settle();
            assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));assertEquals(2,taken.size());
            assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());assertFalse(delivery.pending());
            stored(ANA,"synthetic");load(OFFICIAL);settle();assertEquals("back to the first account",2,taken.size());
        }
        stored("'null'",null);
    }
    /** The stored person and the token are two values: the server's answer is the one that counts when taking it. */
    @Test public void onlyTheAccountConfirmedForItMayTakeAFile() throws Exception {
        enter(ANA);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        assertEquals("false",js("begin(' ')"));assertTrue(delivery.pending());
        assertEquals("false",js("begin('other')"));settle();
        assertFalse(delivery.pending());assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());
        stored("'null'",null);
    }
    /** Nobody was signed in: no later page decides by itself whose it is, and the first account that takes it keeps it. */
    @Test public void aFileWithoutAnOwnerWaitsForThePersonToSay() throws Exception {
        load(OFFICIAL);stored(ANA,null);main(()->offer("escala.pdf",file(10)));waitForTaken(1);assertEquals("true",ask());assertEquals("not without the person saying so","false",js("begin('Ana',true)"));
        stored(ANA,"synthetic");load(OFFICIAL);waitForTaken(2);assertEquals("true",ask());
        assertEquals("true",js("begin()"));
        load(OFFICIAL);waitForTaken(3);assertEquals("false",ask());
        assertEquals("false",js("begin('other')"));settle();assertFalse(delivery.pending());
        stored("'null'",null);
    }
    /** Android closed the app and another person opened it: the file is still of the first, with the time it had. */
    @Test public void aReopenedFileKeepsItsOwnerAndItsTime() throws Exception {
        for(boolean owned:new boolean[]{true,false}){
            said.clear();taken.clear();if(owned)enter(ANA);else{load(OFFICIAL);stored(ANA,null);load(OFFICIAL);}
            main(()->offer("escala.pdf",file(10)));waitForTaken(1);
            Bundle saved=new Bundle(),later=new Bundle();main(()->{delivery.save(saved);delivery.pause();});
            SystemClock.sleep(1500);stored("'{\"id\":\"other\"}'","synthetic");
            main(()->{delivery.reopen(source,saved);delivery.offer("escala.pdf",file(10),source);delivery.save(later);});settle();
            for(String key:saved.keySet())if(key.endsWith("until"))assertTrue("the wait goes on, it does not start again",Math.abs(later.getLong(key)-saved.getLong(key))<1000);
            if(owned){assertEquals(1,taken.size());assertFalse(delivery.pending());assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());}
            else{
                waitForTaken(2);assertEquals("true",ask());
                main(()->{offer("escala.pdf",file(10));delivery.save(later);});
                for(String key:saved.keySet())if(key.endsWith("until"))assertTrue("shared again: a new wait",later.getLong(key)-saved.getLong(key)>1000);
                main(()->delivery.abandon());
            }
        }
        stored("'null'",null);
    }
    private void account(String user) throws Exception {
        js("(localStorage.setItem('crewcheck_auth_user',"+user+"),dispatchEvent(new CustomEvent('crewcheck:auth-changed')))");
    }
    /** A share usually opens another screen: the first one lets the same file go, without a late "not imported". */
    @Test public void theSameFileOnAnotherScreenIsNotWaitedForTwice() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        String[] id={taken.get(0).split(":")[0]},page={js("at").replace("\"","")},offer={js("offer").replace("\"","")};SharedPdfDelivery first=delivery;List<String> other=new CopyOnWriteArrayList<>();
        main(()->{
            SharedPdfDelivery second=new SharedPdfDelivery(()->null,600_000,new SharedPdfDelivery.Listener(){
                @Override public void confirmed(){other.add("confirmed");}
                @Override public void problem(String message){other.add(message);}
            });
            second.offer("escala.pdf",file(10),null);
            assertFalse(first.pending());assertEquals("the first page may no longer import it","",first.take(id[0],page[0],offer[0],"Ana",true));assertTrue(second.pending());
            second.abandon();
            // A screen without room for it does not take it away from the one that has it.
            offer("escala.pdf",file(10));
            for(int i=-2;i<=2;i++)second.offer("grande.pdf",file(10_000_000+i),null);assertTrue(second.pending());other.removeIf(SharedPdfDelivery.QUEUED::equals);
            second.offer("escala.pdf",file(10),null);assertTrue("still here",delivery.pending());second.abandon();
        });
        settle();assertTrue(said.toString(),said.isEmpty());assertEquals("["+SharedPdfDelivery.LOST+", "+SharedPdfDelivery.FULL+", "+SharedPdfDelivery.LOST+"]",other.toString());
    }
    /** The first screen is importing it: the second says so and starts nothing, and a refusal of the first leaves nothing behind. */
    @Test public void aFileBeingImportedOnAnotherScreenIsNotStartedAgain() throws Exception {
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        assertEquals("true",js("begin()"));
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
        load(OFFICIAL);stored(ANA,null);main(()->offer("escala.pdf",file(5000)));waitForTaken(1);
        assertEquals("not taken yet","false",js("AndroidCrewCheckNative.returnSharedPdf(taken[0],receipt)"));
        assertEquals("true",js("begin()"));
        SystemClock.sleep(4000);
        assertFalse(delivery.giveBack(taken.get(0).split(":")[0],"another receipt"));
        String given=js("receipt").replace("\"","");js("(delete window.__crewcheckPendingNativePdf,taken.length=0)");
        assertTrue(delivery.giveBack(taken.get(0).split(":")[0],given));waitForTaken(2);
        SystemClock.sleep(3500);
        assertEquals("the first limit does not drop the second copy","\"object\"",js("typeof __crewcheckPendingNativePdf"));
        assertTrue(said.toString(),said.isEmpty());assertEquals(1,taken.stream().distinct().count());
        assertEquals("true",js("confirmLast()"));settle();
        assertEquals("[confirmed]",said.toString());
    }
    /** An answer still on its way from the page before: it can no longer take or refuse the file, but a finished import counts. */
    @Test public void thePageLeftBehindCannotRefuseTheFileOfTheNext() throws Exception {
        load(OFFICIAL);stored(ANA,null);main(()->offer("escala.pdf",file(10)));waitForTaken(1);
        String id=taken.get(0).split(":")[0],before=js("at").replace("\"",""),offer=js("offer").replace("\"","");
        String given=delivery.take(id,before,offer,"Ana",true);assertFalse(given.isEmpty());
        load(OFFICIAL);waitForTaken(2);
        assertEquals("the same file, with the same id",1,taken.stream().distinct().count());
        assertEquals("",delivery.take(id,before,offer,"Ana",true));assertEquals("","",delivery.read(id,given,before,"0")+delivery.describe(id,given,before));for(String proof:new String[]{before,offer,given,"",null})assertFalse(delivery.decline(id,proof));assertFalse(delivery.giveBack(id,given));assertFalse(delivery.discard(before));assertFalse(delivery.renew(before));settle();
        assertTrue(said.toString(),said.isEmpty());assertTrue(delivery.pending());
        assertEquals("true",js("begin()"));
        String now=js("at").replace("\"","");
        assertFalse(delivery.acknowledge(id,before,before,"Ana","stored"));assertFalse("not with the page of now",delivery.acknowledge(id,given,now,"Ana","stored"));assertTrue(delivery.acknowledge(id,given,before,"Ana","stored"));settle();
        assertEquals("[confirmed]",said.toString());assertFalse(delivery.pending());
    }
    /** The timer stops while the phone sleeps, so an import can be over without having been let go. */
    @Test public void aFileSharedAgainAfterTheTimeIsOverIsANewImport() throws Exception {
        main(()->web.destroy());start(600_000,2500);
        load(OFFICIAL);main(()->offer("escala.pdf",file(10)));waitForTaken(1);String page=js("at").replace("\"",""),offer=js("offer").replace("\"","");
        main(()->{
            assertFalse(delivery.take(taken.get(0).split(":")[0],page,offer,"Ana",true).isEmpty());SystemClock.sleep(7700);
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
        assertEquals("true",js("begin()"));SystemClock.sleep(3000);
        assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());
        for(String wrong:new String[]{"'share_other',receipt,at,'Ana','stored'","taken[0],'other',at,'Ana','stored'","taken[0],receipt,'99','Ana','stored'","taken[0],receipt,at,'other','stored'","taken[0],receipt,at,'Ana',''"})
            assertEquals("late or not, for its own file, page and account","false",js("AndroidCrewCheckNative.confirmSharedPdf("+wrong+")"));
        assertEquals("nothing is read after the time","0",js("size()"));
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
        assertEquals("true",js("begin()"));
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
    /** 35 MB as base64, the largest the app accepts, read in pieces, also with little memory left. */
    @Test public void theLargestFileIsReadInPieces() throws Exception {
        load(OFFICIAL);String data=file(48_000_000);List<byte[]> ballast=new ArrayList<>();
        try{while(true)ballast.add(new byte[4_000_000]);}catch(OutOfMemoryError full){for(int i=0;i<10&&!ballast.isEmpty();i++)ballast.remove(ballast.size()-1);}
        main(()->offer("maior.pdf",data));waitForTaken(1);
        assertEquals("true",js("begin()"));assertEquals("48000000",js("size()"));
        android.util.Log.i("SharedPdf","48000000 characters read with "+ballast.size()*4+" MB taken, limit "+Runtime.getRuntime().maxMemory()/1_000_000+" MB");
        ballast.clear();assertTrue(said.toString(),said.isEmpty());
        assertEquals("true",js("confirmLast()"));settle();assertEquals("[confirmed]",said.toString());assertFalse(delivery.pending());
    }
    /** Before the account is confirmed the page can find nothing about the file, in what it was sent or by asking. */
    @Test public void thePageLearnsNothingAboutTheFileBeforeItIsAllowed() throws Exception {
        enter("'{\"id\":\"other\"}'");main(()->offer("segredo-escala.pdf",file(1000)));waitForTaken(1);
        assertEquals("\"ask,document,expiresAt,offer,ok,shareId\"",js("Object.keys(__crewcheckPendingNativePdf).sort().join()"));
        assertEquals("false",js("(seen.join()+JSON.stringify(Object.keys(window).filter(function(k){return k.indexOf('__crewcheck')===0;}).map(function(k){return String(window[k]);}))).indexOf('segredo')>=0||seen.join().indexOf('aaaa')>=0"));
        for(String receipt:new String[]{"''","null","offer","'other'"})for(String page:new String[]{"at","'99'"}){
            assertEquals("\"\"",js("AndroidCrewCheckNative.readSharedPdf(taken[0],"+receipt+","+page+",'0')"));
            assertEquals("\"\"",js("AndroidCrewCheckNative.describeSharedPdf(taken[0],"+receipt+","+page+")"));
        }
        assertEquals("an offer of another delivery","\"\"",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at,'other','other',true)"));
        assertEquals("true",js("begin('other',true)"));assertEquals("1000",js("size()"));assertTrue(js("name()").contains("segredo-escala.pdf"));
        for(String from:new String[]{"'-1'","'1000'","'x'","null"})assertEquals("\"\"",js("AndroidCrewCheckNative.readSharedPdf(taken[0],receipt,at,"+from+")"));
        stored("'null'",null);
    }
    /** Any change of session ends the offer, although the person and the token are the same again in the end. */
    @Test public void aChangeOfSessionEndsTheOfferEvenWithTheSamePerson() throws Exception {
        enter(ANA);main(()->offer("escala.pdf",file(10)));waitForTaken(1);assertEquals("false",ask());
        for(String event:new String[]{"new Event('crewcheck:auth-will-change')","new CustomEvent('crewcheck:auth-changed')","new CustomEvent('crewcheck:auth-expired')",
            "new StorageEvent('storage',{key:'crewcheck_auth_token'})","new StorageEvent('storage',{key:'crewcheck_auth_user',newValue:"+ANA+"})","new StorageEvent('storage')"}){
            assertEquals("gone at once: "+event,"\"undefined\"",js("(window.old=offer,dispatchEvent("+event+"),typeof __crewcheckPendingNativePdf)"));settle();
            assertEquals(event,"true",js("old!==offer&&__crewcheckPendingNativePdf.offer===offer"));assertEquals(event,"true",ask());
            assertEquals("the earlier offer: "+event,"\"\"",js("AndroidCrewCheckNative.takeSharedPdf(taken[0],at,old,'Ana',true)"));
            assertEquals("not without asking: "+event,"false",js("begin('Ana',true)"));assertTrue(delivery.pending());
        }
        js("dispatchEvent(new StorageEvent('storage',{key:'other'}))");settle();assertEquals("false",js("old===offer"));
        // Halfway through the content.
        assertEquals("true",js("begin()"));assertEquals("10",js("size()"));
        js("dispatchEvent(new CustomEvent('crewcheck:auth-changed'))");settle();
        assertEquals("0",js("size()"));assertEquals("\"\"",js("name()"));assertTrue(delivery.pending());
        assertEquals("true",js("AndroidCrewCheckNative.returnSharedPdf(taken[0],receipt)"));settle();assertEquals("true",ask());
        // Another screen went to someone else and back: storage has Ana again, but the event tells.
        js("dispatchEvent(new StorageEvent('storage',{key:'crewcheck_auth_user',oldValue:"+ANA+",newValue:'{\"id\":\"other\"}'}))");settle();
        assertFalse(delivery.pending());assertEquals("["+SharedPdfDelivery.LOST+"]",said.toString());assertEquals("\"undefined\"",js("typeof __crewcheckPendingNativePdf"));
        stored("'null'",null);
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
