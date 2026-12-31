package com.crewcheck.app;

import android.content.Intent;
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
    static final String QUEUED="Outro PDF ainda está sendo importado. Este vem em seguida.";
    static final String LOST="O PDF não chegou a ser importado. Compartilhe de novo.";
    private static final String FILES="shared_pdf_waiting",UNTIL="shared_pdf_waiting_until";
    private static final int NONE=-1;
    private static final long LIFE=10*60_000;
    private static final class Share {
        final String id="share_"+UUID.randomUUID(),name,data;
        /** Where a recreated screen would read the file again; null for a picked file, which it cannot. */
        Intent source;
        /** The page is importing it, perhaps waiting for the person to review: no notice, and more time. */
        boolean taken;
        long deadline;int armed;
        Share(String name,String data,Intent source){this.name=name;this.data=data;this.source=source;}
    }

    private final Supplier<WebView> page;
    private final long patience,life;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayDeque<Share> waiting=new ArrayDeque<>();
    /** Given up while the page was importing them. */
    private final Set<String> late=new HashSet<>();
    /** Android opens a second screen for a share; screens are used on the main thread and leave in abandon. */
    private static final List<SharedPdfDelivery> SCREENS=new ArrayList<>();
    /** Answered or let go since the app started. */
    private static final Set<String> SETTLED=ConcurrentHashMap.newKeySet();
    private int current,sentTo=NONE;
    private boolean ready;

    SharedPdfDelivery(Supplier<WebView> page,long patience,Listener listener){this(page,patience,LIFE,listener);}
    SharedPdfDelivery(Supplier<WebView> page,long patience,long life,Listener listener){this.page=page;this.patience=patience;this.life=life;this.listener=listener;}

    synchronized boolean pending(){return !waiting.isEmpty();}

    /** For a screen that Android closes and opens again, always with its first intent. */
    synchronized void save(Bundle out){
        ArrayList<String> files=new ArrayList<>();
        for(Share share:waiting)files.add(key(share));
        out.putStringArrayList(FILES,files);
        out.putLong(UNTIL,waiting.isEmpty()?0:System.currentTimeMillis()+waiting.peek().deadline-SystemClock.elapsedRealtime());
    }
    /** Before that intent is read: only a share still waiting is read again, as whoever is using the phone now may be
     * someone else. The others that waited cannot be, so say so. */
    void reopen(Intent opened,Bundle saved){
        List<String> files=saved==null?null:saved.getStringArrayList(FILES);
        if(files==null)files=new ArrayList<>();
        String file=file(opened);long left=saved==null?0:saved.getLong(UNTIL)-System.currentTimeMillis();
        boolean again=saved==null&&(opened.getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)==0,lost=false;
        for(String waited:files){
            if(SETTLED.contains(waited))continue;
            if(!again&&!file.isEmpty()&&waited.startsWith(file+"#")&&left>0&&left<=3*LIFE)again=true;else lost=true;
        }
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
            SETTLED.remove(key(share));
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
    void pageReady(){synchronized(this){ready=true;}deliver();}

    /** The first file starts waiting for an answer, from now. */
    private synchronized void arm(){
        sentTo=NONE;Share share=waiting.peek();if(share==null)return;
        share.taken=false;
        // Only the id: the file must not stay in memory after its answer.
        String id=share.id;int turn=++share.armed;
        main.postDelayed(()->{if(unanswered(id,turn))listener.problem(NOT_CONFIRMED);},patience);
        expireIn(share,life);
    }
    private void expireIn(Share share,long time){share.deadline=SystemClock.elapsedRealtime()+time;main.postDelayed(this::deliver,time);}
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
                if(waiting.peek().taken)late.add(waiting.peek().id);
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
                .concat("\";payload.expiresAt=Date.now()+"+left+";window.__crewcheckPendingNativePdf=payload;"
                    // These stay after the answer, so they hold the id and never the file.
                    +"var id=payload.shareId,until=payload.expiresAt;function drop(){var p=window.__crewcheckPendingNativePdf;if(p&&p.shareId===id)delete window.__crewcheckPendingNativePdf;}"
                    +"function who(){try{var u=JSON.parse(localStorage.getItem('crewcheck_auth_user'))||{};return [u.id,u.email].map(function(v){return String(v||'').toLowerCase();});}catch(e){return ['',''];}}"
                    +"var owner=who();setTimeout(function(){var p=window.__crewcheckPendingNativePdf;if(p&&p.expiresAt===until)drop();},"+left+");"
                    // Signing in, or again as the same person, keeps the file. Signing out or another account drops it, also
                    // when it happened on another screen of the app, which this one only learns from storage.
                    +"function changed(){var now=who();if(!(owner[0]||owner[1])||owner[0]&&now[0]===owner[0]||owner[1]&&now[1]===owner[1]){owner=now;return;}"
                    +"window.removeEventListener('crewcheck:auth-changed',changed);window.removeEventListener('storage',changed);drop();try{AndroidCrewCheckNative.discardSharedPdfs();}catch(e){}}"
                    +"window.addEventListener('crewcheck:auth-changed',changed);window.addEventListener('storage',changed);"
                    +"window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return true;})();"+CrewCheckGuardedWebView.END);
            web.evaluateJavascript(script,ran->{if(!"true".equals(ran))notDelivered(share,to);});
        }catch(OutOfMemoryError tooLarge){
            if(release(share.id)){listener.problem(TOO_LARGE);main.post(this::deliver);}
        }catch(JSONException|RuntimeException failed){notDelivered(share,to);}
    }
    /** From the page, on the bridge thread, right before it imports. False when the app no longer holds the file, or sent it to a
     * later page: then it must not. */
    synchronized boolean take(String received,String document){
        if(received==null||!fromCurrentPage(document)||waiting.isEmpty()||!waiting.peek().id.equals(received.trim()))return false;
        expireIn(waiting.peek(),3*life);
        return waiting.peek().taken=true;
    }
    /** From the page, on the bridge thread, once the roster was imported and stored. True of any page, also one already left behind. */
    boolean acknowledge(String received){
        if(received==null||!release(received.trim())&&!wasLate(received.trim()))return false;
        main.post(()->{listener.confirmed();deliver();});
        return true;
    }
    /** From the page: cancelled, unreadable or no longer allowed. The file is let go, without claiming success. The page
     * left behind cancels its own import; the one after it still has the file. */
    synchronized boolean decline(String received,String document){
        if(received==null||!fromCurrentPage(document)||!release(received.trim()))return false;
        main.post(()->{listener.problem(NOT_IMPORTED);deliver();});
        return true;
    }
    /** From the page: its session ended during the import. Sent again, to wait for the same person to sign in. */
    synchronized boolean giveBack(String received,String document){
        if(received==null||!fromCurrentPage(document)||waiting.isEmpty()||!waiting.peek().id.equals(received.trim())||!waiting.peek().taken)return false;
        arm();main.post(this::deliver);
        return true;
    }
    /** From the page, on sign-out or another account. */
    void discard(){main.post(this::abandon);}
    /** This screen is over. */
    void abandon(){
        boolean lost;
        SCREENS.remove(this);
        synchronized(this){
            lost=!waiting.isEmpty();
            for(Share share:waiting)forget(share);
            waiting.clear();sentTo=NONE;
            // Timers would keep a closed screen in memory.
            main.removeCallbacksAndMessages(null);
        }
        if(lost)listener.problem(LOST);
    }
    /** Android will open this screen again: then reopen reads what it can and speaks for the rest. */
    synchronized void pause(){SCREENS.remove(this);waiting.clear();sentTo=NONE;main.removeCallbacksAndMessages(null);}
    private boolean fromCurrentPage(String document){return String.valueOf(current).equals(document);}
    private synchronized boolean wasLate(String id){return late.remove(id);}
    private synchronized void notDelivered(Share share,int to){if(waiting.peek()==share&&sentTo==to)sentTo=NONE;}
    private synchronized boolean release(String share){
        if(waiting.isEmpty()||!waiting.peek().id.equals(share))return false;
        forget(waiting.remove());arm();return true;
    }
    /** At once, on the calling thread: a screen recreated right after must not find the same share again. */
    private static void forget(Share share){if(share.source!=null)share.source.setAction(Intent.ACTION_MAIN);SETTLED.add(key(share));}
}
