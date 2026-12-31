package com.crewcheck.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/** PDFs shared with the app, each kept until the official CrewCheck page says, with the same id, that it was imported
 * or that it was not. Running the script is not an answer: the page may have changed, and then nothing ran.
 * The page asks about one import at a time, so a second file waits for the first. Each page gets a file once; the next
 * official page gets it again while there is no answer, and a page left behind can no longer take or refuse it. A file nobody took in ten minutes, or left behind when the
 * account changes, is let go here and in the page: whoever uses the phone next must not be asked to import it. */
final class SharedPdfDelivery {
    interface Listener {
        void confirmed();
        void problem(String message);
    }
    static final String TOO_LARGE="PDF grande demais para a memória deste aparelho. Importe um arquivo menor.";
    static final String NOT_CONFIRMED="O PDF ainda não foi importado. Entre no CrewCheck para concluir. Se nada aparecer, compartilhe de novo.";
    static final String NOT_IMPORTED="O PDF não foi importado. Se quiser tentar de novo, compartilhe outra vez.";
    static final String IN_PROGRESS="Este PDF já está sendo importado. Conclua a importação no CrewCheck.";
    static final String QUEUED="Outro PDF ainda está à espera. Este vem em seguida.";
    private static final String OPEN="open:";
    static final String ELSEWHERE="Outra importação está aberta em outra tela do CrewCheck. Conclua ou cancele, e este PDF vem em seguida.";
    static final String LOST="O PDF não chegou a ser importado. Compartilhe de novo.";
    private static final String FILES="shared_pdf_waiting",UNTIL="shared_pdf_waiting_until",OWNERS="shared_pdf_owners";
    static final String REFUSED="!",WAIT="?";
    private static final int NONE=-1;
    private static final long LIFE=10*60_000;
    private static final class Share {
        final String id="share_"+UUID.randomUUID(),name,data;
        /** Where a recreated screen would read the file again; null for a picked file, which it cannot. */
        Intent source;
        /** The page is importing it, perhaps waiting for the person to review: no notice, and more time. */
        boolean taken;
        /** The account it belongs to, by the id of the server; empty when nobody was signed in to receive it. */
        String owner="";
        /** Only the first page to get it may say whose it is without asking the person. */
        boolean fresh=true;
        /** The page that was open when it was shared; NONE until the first one is ready. */
        int born=NONE;
        /** Given to the page that took it, for that one import, and the only thing that answers for it. */
        String receipt="";final Set<String> receipts=new HashSet<>();
        long deadline,end=Long.MAX_VALUE;int armed;boolean blocked;
        Share(String name,String data,Intent source){this.name=name;this.data=data;this.source=source;}
    }

    private final Supplier<WebView> page;
    private final long patience,life;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayDeque<Share> waiting=new ArrayDeque<>();
    /** Receipts of files given up while the page was importing them. */
    private final Set<String> late=new HashSet<>();
    /** Android opens a second screen for a share; screens are used on the main thread and leave in abandon. */
    private static final List<SharedPdfDelivery> SCREENS=new ArrayList<>();
    /** Answered or let go; also kept on the phone, as a hash and a time, for when Android closes the app after save. */
    static final Set<String> SETTLED=ConcurrentHashMap.newKeySet();
    /** What reopen allowed to be read again, for the offer that follows. */
    private Intent restored;private String restoredOwner;private long restoredEnd;
    /** The screen whose page is importing a file: a second import would cancel the review of the first. */
    private static final AtomicReference<SharedPdfDelivery> IMPORTING=new AtomicReference<>();
    private int current,sentTo=NONE;
    private boolean ready;

    SharedPdfDelivery(Supplier<WebView> page,long patience,Listener listener){this(page,patience,LIFE,listener);}
    SharedPdfDelivery(Supplier<WebView> page,long patience,long life,Listener listener){this.page=page;this.patience=patience;this.life=life;this.listener=listener;}

    synchronized boolean pending(){return !waiting.isEmpty();}

    /** For a screen that Android closes and opens again, always with its first intent. */
    synchronized void save(Bundle out){
        ArrayList<String> files=new ArrayList<>(),owners=new ArrayList<>();
        for(Share share:waiting){files.add(key(share));owners.add(share.owner);}
        out.putStringArrayList(FILES,files);out.putStringArrayList(OWNERS,owners);
        out.putLong(UNTIL,waiting.isEmpty()?0:System.currentTimeMillis()+waiting.peek().deadline-SystemClock.elapsedRealtime());
    }
    /** Before that intent is read: only a share still waiting is read again, as whoever is using the phone now may be
     * someone else. The others that waited cannot be, so say so. */
    void reopen(Intent opened,Bundle saved){
        List<String> files=saved==null?null:saved.getStringArrayList(FILES);
        if(files==null)files=new ArrayList<>();
        List<String> owners=saved==null?null:saved.getStringArrayList(OWNERS);
        String file=file(opened);long left=saved==null?0:saved.getLong(UNTIL)-System.currentTimeMillis();
        boolean again=saved==null&&(opened.getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)==0,lost=false;
        for(String waited:files){
            if(settled(waited))continue;
            if(!again&&!file.isEmpty()&&waited.startsWith(file+"#")&&left>0&&left<=3*LIFE){
                again=true;restored=opened;restoredEnd=SystemClock.elapsedRealtime()+left;
                restoredOwner=owners==null||owners.size()!=files.size()?"":owners.get(files.indexOf(waited));
            }else lost=true;
        }
        if(saved==null)lost=fellOver(again?file:"");else unmark(files);
        if(!again)opened.setAction(Intent.ACTION_MAIN);
        if(lost)listener.problem(LOST);
    }
    /** What an intent shares, the same after Android stores and restores it; empty for nothing or a picked file. */
    private static String file(Intent source){
        if(source==null)return "";
        Object stream=null;
        // Any app may open this one, with extras that cannot be read here.
        try{stream=source.getParcelableExtra(Intent.EXTRA_STREAM);}catch(RuntimeException unreadable){}
        if(stream==null)stream=source.getData();
        if(stream==null&&source.getClipData()!=null&&source.getClipData().getItemCount()>0)stream=source.getClipData().getItemAt(0).getUri();
        return stream==null?"":stream.toString();
    }

    /** An app may share different files from one address. */
    private static String key(Share share){return file(share.source)+"#"+share.data.length()+":"+share.data.hashCode();}

    void offer(String filename,String base64,Intent source){
        boolean busy=false,queued=false,elsewhere=false;
        // What expired while the phone slept is no longer under way.
        for(SharedPdfDelivery screen:SCREENS)screen.deliver();
        for(SharedPdfDelivery screen:SCREENS)if(screen!=this)elsewhere|=screen.handOver(base64);
        if(elsewhere){
            // One import is enough. If it fails, that screen says so.
            if(source!=null)source.setAction(Intent.ACTION_MAIN);
            listener.problem(IN_PROGRESS);return;
        }
        if(!SCREENS.contains(this))SCREENS.add(this);
        synchronized(this){
            Share share=null;
            for(Share same:waiting)if(same.data.equals(base64))share=same;
            if(share==null){queued=!waiting.isEmpty();waiting.add(share=new Share(filename,base64,source));}
            else{
                // Shared again, as the notice suggests: still one import, sent once more unless it is under way.
                if(share.source!=source)forget(share);
                share.source=source;busy=share.taken;
            }
            // Shared now by whoever is here, unless Android is only opening the screen again.
            share.fresh=source==null||source!=restored;
            share.end=Long.MAX_VALUE;share.born=ready?current:NONE;
            if(!share.fresh){share.owner=restoredOwner;share.end=restoredEnd;restored=null;}
            settle(share,false);
            if(waiting.peek()==share&&!busy)arm();
        }
        if(busy)listener.problem(IN_PROGRESS);
        if(queued)listener.problem(QUEUED);
        deliver();
    }
    /** The same file is now with another screen of the app, so this one stops waiting for it, unless its import is under way: then true. */
    private boolean handOver(String base64){
        synchronized(this){
            for(Share share:waiting)if(share.taken&&share.data.equals(base64))return true;
            Share first=waiting.peek();
            for(Share share:new ArrayList<>(waiting))if(share.data.equals(base64)){forget(share);waiting.remove(share);}
            if(waiting.peek()==first)return false;
            arm();
        }
        main.post(this::deliver);
        return false;
    }
    synchronized void pageStarted(){
        current++;ready=false;
        if(!waiting.isEmpty()&&waiting.peek().taken)arm();
    }
    /** An official page finished loading. */
    void pageReady(){
        synchronized(this){ready=true;for(Share share:waiting)if(share.born==NONE)share.born=current;}
        deliver();
    }

    /** The first file starts waiting for an answer, from now. */
    private synchronized void arm(){
        IMPORTING.compareAndSet(this,null);
        sentTo=NONE;Share share=waiting.peek();if(share==null)return;
        share.taken=false;share.receipt="";
        // Only the id: the file must not stay in memory after its answer.
        String id=share.id;int turn=++share.armed;
        main.postDelayed(()->{if(unanswered(id,turn))listener.problem(NOT_CONFIRMED);},patience);
        expireIn(share,Math.min(life,share.end-SystemClock.elapsedRealtime()));
    }
    private void expireIn(Share share,long time){share.deadline=SystemClock.elapsedRealtime()+time;main.postDelayed(this::deliver,Math.max(0,time));}
    private synchronized boolean unanswered(String id,int turn){
        Share share=waiting.peek();
        return share!=null&&share.id.equals(id)&&share.armed==turn&&!share.taken;
    }
    /** Never before an official page is ready: a blank page could only refuse a large file. */
    private void deliver(){
        boolean expired=false;WebView web=page.get();Share share;int to;long left;
        synchronized(this){
            // Real time, sleep included; the timer alone stops while the phone sleeps.
            while(!waiting.isEmpty()&&SystemClock.elapsedRealtime()>=waiting.peek().deadline){
                if(waiting.peek().taken)late.addAll(waiting.peek().receipts);
                release(waiting.peek().id);expired=true;
            }
            share=waiting.peek();to=current;
            left=share==null?0:share.deadline-SystemClock.elapsedRealtime();
            if(web==null||!ready||sentTo==current)share=null;
            else if(share!=null)sentTo=current;
        }
        if(expired)listener.problem(LOST);
        if(share!=null)send(web,share,to,left);
    }
    private void send(WebView web,Share share,int to,long left){
        try{
            String about=new JSONObject().put("ok",true).put("filename",share.name).put("sourceFileName",share.name).put("shareId",share.id).put("document",String.valueOf(to)).toString();
            // concat allocates each result once at its exact size; a builder would hold more copies of a large file.
            String script=(CrewCheckGuardedWebView.onlyHere(web.getContext())+"(function(){var payload="+about+";payload.dataBase64=\"").concat(share.data)
                .concat("\";payload.expiresAt=Date.now()+"+left+";"
                    +"function who(){try{return String((JSON.parse(localStorage.getItem('crewcheck_auth_user'))||{}).id||'').trim();}catch(e){return '';}}"
                    +"function signed(){try{return !!localStorage.getItem('crewcheck_auth_token');}catch(e){return false;}}"
                    +"var seen=who();payload.owner=AndroidCrewCheckNative.ownSharedPdf(payload.shareId,payload.document,seen,signed());"
                    +"if(payload.owner==='"+REFUSED+"')return true;window.__crewcheckPendingNativePdf=payload;"
                    // These stay after the answer, so they hold the id and never the file.
                    +"var id=payload.shareId,d=payload.document,until=payload.expiresAt;function drop(){var p=window.__crewcheckPendingNativePdf;if(p&&p.shareId===id)delete window.__crewcheckPendingNativePdf;}"
                    +"setTimeout(function(){var p=window.__crewcheckPendingNativePdf;if(p&&p.expiresAt===until)drop();},"+left+");"
                    // The first sign-in, or again with the same id, keeps the file. Signing out or another account drops it,
                    // also when it happened on another screen of the app, which this one only learns from storage.
                    +"function changed(){var now=who();if(!seen){seen=now;return;}if(now===seen)return;"
                    +"window.removeEventListener('crewcheck:auth-changed',changed);window.removeEventListener('storage',changed);drop();try{AndroidCrewCheckNative.discardSharedPdfs(d);}catch(e){}}"
                    +"window.addEventListener('crewcheck:auth-changed',changed);window.addEventListener('storage',changed);"
                    +"window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return true;})();"+CrewCheckGuardedWebView.END);
            web.evaluateJavascript(script,ran->{if(!"true".equals(ran))notDelivered(share,to);});
        }catch(OutOfMemoryError tooLarge){
            if(release(share.id)){listener.problem(TOO_LARGE);main.post(this::deliver);}
        }catch(JSONException|RuntimeException failed){notDelivered(share,to);}
    }
    /** From the script that delivers it: whose the file is, empty while unknown, or REFUSED when the page has another account. */
    synchronized String own(String received,String document,String account,boolean signedIn){
        Share share=held(received);
        if(share==null||!fromCurrentPage(document))return REFUSED;
        String now=account==null?"":account.trim();
        // Also those behind it: their turn may come on a later page, with someone else.
        for(Share each:waiting){
            if(each.fresh&&each.born==current&&signedIn&&each.owner.isEmpty())each.owner=now;
            each.fresh=false;
        }
        if(share.owner.isEmpty()||share.owner.equals(now))return share.owner;
        loseAll();return REFUSED;
    }
    /** From the page, on the bridge thread, right before it imports, with the account the server has just confirmed. Empty
     * when the app no longer holds the file, sent it to a later page or keeps it for another account: then it must not.
     * WAIT while another screen of the app is importing: later. */
    synchronized String take(String received,String document,String account){
        Share share=held(received);String now=account==null?"":account.trim();
        if(share==null||!fromCurrentPage(document)||now.isEmpty()||share.taken||SystemClock.elapsedRealtime()>=share.deadline)return "";
        if(!share.owner.isEmpty()&&!share.owner.equals(now)){loseAll();return "";}
        if(!IMPORTING.compareAndSet(null,this)){
            // Its time does not run while it cannot begin, and the other notice, to sign in, would mislead.
            share.armed++;expireIn(share,Math.min(life,share.end-SystemClock.elapsedRealtime()));
            if(!share.blocked)main.post(()->listener.problem(ELSEWHERE));
            share.blocked=true;return WAIT;
        }
        share.owner=now;
        share.taken=true;share.receipts.add(share.receipt=UUID.randomUUID().toString());
        expireIn(share,3*life);
        return share.receipt;
    }
    /** From the page, on the bridge thread, once the roster was stored for the account of the receipt. A page left behind
     * may still say so: its receipt proves that it was given the file, and what it stored is stored. */
    synchronized boolean acknowledge(String received,String receipt){
        Share share=held(received);
        if(receipt==null||receipt.isEmpty()||!(share!=null&&share.receipts.contains(receipt)&&release(share.id))&&!late.remove(receipt))return false;
        main.post(()->{listener.confirmed();deliver();});
        return true;
    }
    /** From an older copy of the page, which knows no receipts and answers alike for an import that worked and one that did
     * not: the file is let go and the app claims nothing. */
    synchronized boolean leave(String received){
        Share share=held(received);
        if(share==null||!share.receipts.isEmpty())return false;
        release(share.id);main.post(this::deliver);
        return true;
    }
    /** From the page: cancelled or unreadable, with its receipt; or not wanted, before taking it, with its document. The
     * file is let go, without claiming success. A page left behind cannot: the one after it has the file. */
    synchronized boolean decline(String received,String proof){
        Share share=held(received);
        if(share==null||proof==null||!(share.taken?proof.equals(share.receipt):fromCurrentPage(proof)))return false;
        release(share.id);
        main.post(()->{listener.problem(NOT_IMPORTED);deliver();});
        return true;
    }
    /** From the page: its session ended during the import. Sent again, to wait for the same person to sign in. */
    synchronized boolean giveBack(String received,String receipt){
        Share share=held(received);
        if(share==null||!share.taken||!share.receipt.equals(receipt))return false;
        arm();main.post(this::deliver);
        return true;
    }
    /** From the page, on sign-out or another account. The page after it answers for itself, in own. */
    synchronized boolean discard(String document){
        if(!fromCurrentPage(document))return false;
        main.post(this::abandon);return true;
    }
    private Share held(String received){
        Share share=waiting.peek();
        return share!=null&&received!=null&&share.id.equals(received.trim())?share:null;
    }
    /** The account changed: what waits behind was not shared by whoever is here now either. */
    private void loseAll(){
        for(Share share:waiting)forget(share);
        waiting.clear();arm();
        main.post(()->listener.problem(LOST));
    }
    /** This screen is over. */
    void abandon(){
        boolean lost;
        SCREENS.remove(this);
        synchronized(this){
            IMPORTING.compareAndSet(this,null);
            lost=!waiting.isEmpty();
            for(Share share:waiting)forget(share);
            waiting.clear();sentTo=NONE;
            // Timers would keep a closed screen in memory.
            main.removeCallbacksAndMessages(null);
        }
        if(lost)listener.problem(LOST);
    }
    /** Android will open this screen again: then reopen reads what it can and speaks for the rest. */
    synchronized void pause(){SCREENS.remove(this);IMPORTING.compareAndSet(this,null);waiting.clear();sentTo=NONE;main.removeCallbacksAndMessages(null);}
    private boolean fromCurrentPage(String document){return String.valueOf(current).equals(document);}
    private synchronized void notDelivered(Share share,int to){if(waiting.peek()==share&&sentTo==to)sentTo=NONE;}
    private synchronized boolean release(String share){
        if(waiting.isEmpty()||!waiting.peek().id.equals(share))return false;
        forget(waiting.remove());arm();return true;
    }
    /** At once, on the calling thread: a screen recreated right after must not find the same share again. */
    private void forget(Share share){if(share.source!=null)share.source.setAction(Intent.ACTION_MAIN);settle(share,true);}
    private void settle(Share share,boolean over){
        String key=key(share);if(over)SETTLED.add(key);else SETTLED.remove(key);
        SharedPreferences kept=kept();if(kept==null)return;
        SharedPreferences.Editor edit=kept.edit();long now=System.currentTimeMillis();
        for(java.util.Map.Entry<String,?> old:kept.getAll().entrySet())if(!recent(old.getValue(),now))edit.remove(old.getKey());
        if(over)edit.putLong(hash(key),now);else edit.remove(hash(key));
        if(over)edit.remove(mark(key));else edit.putLong(mark(key),now);
        edit.apply();
    }
    /** The app fell over while files waited, and nothing was saved: only the phone remembers. Once, and not about the file
     * that is being read again now, nor while another screen may still hold them. */
    private boolean fellOver(String file){
        SharedPreferences kept=kept();if(kept==null||!SCREENS.isEmpty())return false;
        boolean lost=false;SharedPreferences.Editor edit=kept.edit();
        for(java.util.Map.Entry<String,?> mark:kept.getAll().entrySet())if(mark.getKey().startsWith(OPEN)){
            lost|=recent(mark.getValue(),System.currentTimeMillis())&&(file.isEmpty()||!mark.getKey().startsWith(OPEN+hash(file)));
            edit.remove(mark.getKey());
        }
        edit.apply();return lost;
    }
    /** This screen speaks for what it saved. */
    private void unmark(List<String> files){
        SharedPreferences kept=kept();if(kept==null)return;
        SharedPreferences.Editor edit=kept.edit();for(String waited:files)edit.remove(mark(waited));edit.apply();
    }
    private static String mark(String key){return OPEN+hash(key.substring(0,key.lastIndexOf('#')))+hash(key);}
    private boolean settled(String key){
        SharedPreferences kept=kept();
        return SETTLED.contains(key)||kept!=null&&recent(kept.getAll().get(hash(key)),System.currentTimeMillis());
    }
    /** No saved screen waits longer than this. */
    private static boolean recent(Object time,long now){return time instanceof Long&&Math.abs(now-(Long)time)<=4*LIFE;}
    private SharedPreferences kept(){
        WebView web=page.get();
        return web==null?null:web.getContext().getSharedPreferences("shared_pdf_settled",Context.MODE_PRIVATE);
    }
    private static String hash(String key){
        try{return new java.math.BigInteger(1,java.security.MessageDigest.getInstance("SHA-256").digest(key.getBytes(java.nio.charset.StandardCharsets.UTF_8))).toString(16);}
        catch(java.security.NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
    }
}
