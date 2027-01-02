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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/** PDFs shared with the app, each kept until the official CrewCheck page says, with the same id, that it was imported
 * or that it was not. Running the script is not an answer: the page may have changed, and then nothing ran.
 * The page asks about one import at a time, so a second file waits for the first. Each page gets a file once; the next
 * official page gets it again while there is no answer, and a page left behind can no longer take or refuse it. A file nobody took in ten minutes, or left behind when the
 * account changes, is let go here and in the page: whoever uses the phone next must not be asked to import it.
 * The page is only told that a file waits. Its name and content stay here until the page brings the account that the
 * server confirmed for this very offer, and any change of session makes a new offer. */
final class SharedPdfDelivery {
    interface Listener {
        void confirmed();
        void problem(String message);
    }
    static final String TOO_LARGE="PDF grande demais para a memória deste aparelho. Importe um arquivo menor.";
    static final String NOT_CONFIRMED="O PDF ainda não foi importado. Entre no CrewCheck para concluir. Se já entrou, feche o app, abra e compartilhe de novo.";
    static final String NOT_IMPORTED="O PDF não foi importado. Se quiser tentar de novo, compartilhe outra vez.";
    static final String IN_PROGRESS="Este PDF já está sendo importado. Conclua a importação no CrewCheck.";
    static final String QUEUED="Outro PDF ainda está à espera. Este vem em seguida.";
    static final String FULL="Há PDFs demais à espera. Conclua os anteriores e compartilhe este de novo.";
    /** In characters of base64, enough for the largest file accepted: they all stay in memory. */
    private static final int ROOM=50_000_000;
    private static final String OPEN="open:";
    static final String ELSEWHERE="Outra importação está aberta em outra tela do CrewCheck. Conclua ou cancele, e este PDF vem em seguida.";
    static final String LOST="O PDF não chegou a ser importado. Compartilhe de novo.";
    private static final String FILES="shared_pdf_waiting",UNTIL="shared_pdf_waiting_until",OWNERS="shared_pdf_owners";
    static final String REFUSED="!",WAIT="?",ASK="ask",KNOWN="known";
    /** Of base64, so a multiple of four: each piece is decoded on its own and no whole copy is made. */
    static final int PIECE=1<<20;
    private static final int NONE=-1;
    private static final long LIFE=10*60_000;
    /** Android may open a screen again days later, with what it saved before the answer. */
    private static final long ANSWERED=30L*24*60*60_000;
    /** For whom, where and for which file an import was allowed. Everything it says about itself must match. */
    private static final class Grant {
        final String id,document,owner;
        Grant(String id,String document,String owner){this.id=id;this.document=document;this.owner=owner;}
        boolean matches(String id,String document,String owner){return this.id.equals(id)&&this.document.equals(document)&&this.owner.equals(owner);}
    }
    private static final class Share {
        final String id="share_"+UUID.randomUUID(),name,data;
        /** Where a recreated screen would read the file again; null for a picked file, which it cannot. */
        Intent source;
        /** The page is importing it, perhaps waiting for the person to review: no notice, and more time. */
        boolean taken;
        /** The account it belongs to, by the id that the server confirmed; empty until somebody took it. */
        String owner="";
        /** Who the page had told was signed in before it was shared. Not a proof: it only refuses others and never lets anyone in. */
        String hint="";
        /** The person must say that it goes to their account: nobody was signed in, or the session has changed since. */
        boolean ask;
        /** One delivery to one page in one session; empty when there is none under way. */
        String offer="";
        /** Given to the page that took it, for that one import, and the only thing that answers for it. */
        String receipt="";final Map<String,Grant> receipts=new HashMap<>();int epoch;
        long deadline,end=Long.MAX_VALUE,cap;int armed;boolean blocked;
        Share(String name,String data,Intent source){this.name=name;this.data=data;this.source=source;}
        String bound(){return owner.isEmpty()?hint:owner;}
    }

    private final Supplier<WebView> page;
    private final long patience,life;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayDeque<Share> waiting=new ArrayDeque<>();
    /** Receipts of files given up while the page was importing them. */
    private final Map<String,Grant> late=new HashMap<>();
    /** Android opens a second screen for a share; screens are used on the main thread and leave in abandon. */
    private static final List<SharedPdfDelivery> SCREENS=new ArrayList<>();
    /** Answered or let go; also kept on the phone, as a hash and a time, for when Android closes the app after save. */
    static final Set<String> SETTLED=ConcurrentHashMap.newKeySet();
    /** What reopen allowed to be read again, for the offer that follows. */
    private Intent restored;private String restoredOwner;private long restoredEnd;
    /** The screen whose page is importing a file: a second import would cancel the review of the first. */
    private static final AtomicReference<SharedPdfDelivery> IMPORTING=new AtomicReference<>();
    /** Grows with every change of session that the page tells. */
    private int epoch;
    /** Who is signed in, told by the page on screen; empty for nobody or not told. */
    private String here="";
    private int current,sentTo=NONE;
    private boolean ready;

    SharedPdfDelivery(Supplier<WebView> page,long patience,Listener listener){this(page,patience,LIFE,listener);}
    SharedPdfDelivery(Supplier<WebView> page,long patience,long life,Listener listener){this.page=page;this.patience=patience;this.life=life;this.listener=listener;}

    synchronized boolean pending(){return !waiting.isEmpty();}

    /** For a screen that Android closes and opens again, always with its first intent. */
    synchronized void save(Bundle out){
        ArrayList<String> files=new ArrayList<>(),owners=new ArrayList<>();
        for(Share share:waiting){files.add(key(share));owners.add(share.bound());}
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
        // Without room here the other screen keeps what it has.
        boolean room=!full(base64);
        for(SharedPdfDelivery screen:SCREENS)if(screen!=this)elsewhere|=screen.handOver(base64,room);
        if(elsewhere){
            // One import is enough. If it fails, that screen says so.
            if(source!=null)source.setAction(Intent.ACTION_MAIN);
            listener.problem(IN_PROGRESS);return;
        }
        if(!room){
            if(source!=null)source.setAction(Intent.ACTION_MAIN);
            listener.problem(FULL);return;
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
            share.end=Long.MAX_VALUE;
            if(source!=null&&source==restored){share.hint=restoredOwner;share.ask=true;share.end=restoredEnd;restored=null;}
            else if(!share.taken){
                if(share.bound().isEmpty())share.hint=here;
                // Not known who was here: the page was still loading, or nobody was signed in.
                share.ask=here.isEmpty()||!here.equals(share.bound());
            }
            settle(share,false);
            if(waiting.peek()==share&&!busy)arm();
        }
        if(busy)listener.problem(IN_PROGRESS);
        if(queued)listener.problem(QUEUED);
        deliver();
    }
    /** One file always fits, and so does the same one again. */
    private synchronized boolean full(String base64){
        long taken=base64.length();
        for(Share share:waiting){if(share.data.equals(base64))return false;taken+=share.data.length();}
        return !waiting.isEmpty()&&taken>ROOM;
    }
    /** The same file is now with another screen of the app, so this one stops waiting for it, unless its import is under way: then true. */
    private boolean handOver(String base64,boolean room){
        synchronized(this){
            for(Share share:waiting)if(share.taken&&share.data.equals(base64))return true;
            if(!room)return false;
            Share first=waiting.peek();
            for(Share share:new ArrayList<>(waiting))if(share.data.equals(base64)){forget(share);waiting.remove(share);}
            if(waiting.peek()==first)return false;
            arm();
        }
        main.post(this::deliver);
        return false;
    }
    synchronized void pageStarted(){
        current++;ready=false;here="";
        for(Share share:waiting)share.offer="";
        if(!waiting.isEmpty()&&waiting.peek().taken)arm();
    }
    /** An official page finished loading. */
    void pageReady(){
        int to;synchronized(this){ready=true;to=current;}
        watch(to);deliver();
    }
    private static final String WHO="function id(raw){try{return String((JSON.parse(raw)||{}).id||'').trim();}catch(e){return '';}}"
        +"function who(){try{return id(localStorage.getItem('crewcheck_auth_user'));}catch(e){return '';}}";
    /** From now on the page tells its session, before any file comes: a file is tied to the session already known when it was
     * shared, never to the one found when it is delivered. Signing out or another account drops what waits, also when it
     * happened on another screen of the app, which this one only learns from storage. Any other change, even back to the
     * same person and token, ends the offer: the next one asks the server and the person again. */
    private void watch(int to){
        WebView web=page.get();if(web==null)return;
        String script=CrewCheckGuardedWebView.onlyHere(web.getContext())+"(function(){var d='"+to+"';"+WHO
                +"function signed(){try{return !!localStorage.getItem('crewcheck_auth_token');}catch(e){return false;}}"
                +"var seen=who(),events=['crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired','storage'];"
                +"function tell(){seen=who();try{AndroidCrewCheckNative.sessionSharedPdfs(d,signed()?seen:'');}catch(x){}}"
                +"function moved(e){var stored=e.type==='storage';if(stored&&e.key!==null&&e.key!=='crewcheck_auth_user'&&e.key!=='crewcheck_auth_token')return;"
                +"var other=!!seen&&(who()!==seen||(stored&&e.key==='crewcheck_auth_user'&&id(e.newValue)!==seen));"
                +"delete window.__crewcheckPendingNativePdf;"
                +"try{if(other)AndroidCrewCheckNative.discardSharedPdfs(d);else AndroidCrewCheckNative.renewSharedPdfs(d);}catch(x){}tell();}"
                +"if(window.__crewcheckNativePdfWatch)window.__crewcheckNativePdfWatch();"
                +"events.forEach(function(name){window.addEventListener(name,moved);});"
                +"window.__crewcheckNativePdfWatch=function(){events.forEach(function(name){window.removeEventListener(name,moved);});};"
                +"tell();return true;})();"+CrewCheckGuardedWebView.END;
        // Without an answer the session stays unknown, and then the person is asked.
        web.evaluateJavascript(script,null);
    }
    /** From the page, when it loads and after each change: who is signed in, empty for nobody. */
    synchronized boolean session(String document,String account){
        if(!fromCurrentPage(document))return false;
        here=account==null?"":account.trim();return true;
    }

    /** The first file starts waiting for an answer, from now. */
    private synchronized void arm(){
        IMPORTING.compareAndSet(this,null);
        sentTo=NONE;Share share=waiting.peek();if(share==null)return;
        share.taken=false;share.receipt="";share.offer="";
        // Only the id: the file must not stay in memory after its answer.
        String id=share.id;int turn=++share.armed;share.cap=SystemClock.elapsedRealtime()+3*life;
        main.postDelayed(()->{if(unanswered(id,turn))listener.problem(NOT_CONFIRMED);},patience);
        expireIn(share,Math.min(life,share.end-SystemClock.elapsedRealtime()));
    }
    private void expireIn(Share share,long time){share.deadline=SystemClock.elapsedRealtime()+time;main.postDelayed(this::deliver,Math.max(0,time)+50);} // The timer has another clock and may run a little early.
    private synchronized boolean unanswered(String id,int turn){
        Share share=waiting.peek();
        return share!=null&&share.id.equals(id)&&share.armed==turn&&!share.taken;
    }
    /** Never before an official page is ready: a blank page could only refuse a large file. */
    private void deliver(){
        boolean expired=false;WebView web=page.get();Share share;int to;long left;String offer="";
        synchronized(this){
            // Real time, sleep included; the timer alone stops while the phone sleeps.
            while(!waiting.isEmpty()&&SystemClock.elapsedRealtime()>=waiting.peek().deadline){
                if(waiting.peek().taken)late.putAll(waiting.peek().receipts);
                release(waiting.peek().id);expired=true;
            }
            share=waiting.peek();to=current;
            left=share==null?0:share.deadline-SystemClock.elapsedRealtime();
            if(web==null||!ready||sentTo==current)share=null;
            else if(share!=null){sentTo=current;offer=share.offer=UUID.randomUUID().toString();}
        }
        if(expired)listener.problem(LOST);
        if(share!=null)send(web,share,to,left,offer);
    }
    private void send(WebView web,Share share,int to,long left,String offer){
        try{
            // Nothing about the file itself: whoever is on the page has proved nothing yet.
            String about=new JSONObject().put("ok",true).put("shareId",share.id).put("document",String.valueOf(to)).put("offer",offer).toString();
            String script=CrewCheckGuardedWebView.onlyHere(web.getContext())+"(function(){var payload="+about+";payload.expiresAt=Date.now()+"+left+";"
                    +WHO+"var state=AndroidCrewCheckNative.ownSharedPdf(payload.shareId,payload.document,payload.offer,who());"
                    +"if(state==='"+REFUSED+"')return true;payload.ask=state!=='"+KNOWN+"';"
                    +"window.__crewcheckPendingNativePdf=payload;"
                    +"var share=payload.shareId,until=payload.expiresAt;function drop(){var p=window.__crewcheckPendingNativePdf;if(p&&p.shareId===share)delete window.__crewcheckPendingNativePdf;}"
                    +"setTimeout(function(){var p=window.__crewcheckPendingNativePdf;if(p&&p.expiresAt===until)drop();},"+left+");"
                    +"window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return true;})();"+CrewCheckGuardedWebView.END;
            web.evaluateJavascript(script,ran->{if(!"true".equals(ran))notDelivered(share,to);});
        }catch(JSONException|RuntimeException failed){notDelivered(share,to);}
    }
    /** From the script that announces it: may this page be told? REFUSED when the phone says that another account is here.
     * What the phone says is never a reason to let someone in: only take, with the server's answer, does. */
    synchronized String own(String received,String document,String offer,String account){
        Share share=offered(received,document,offer);
        if(share==null)return REFUSED;
        if(share.bound().isEmpty()){share.ask=true;return ASK;}
        if(share.bound().equals(account==null?"":account.trim()))return share.ask?ASK:KNOWN;
        loseAll();return REFUSED;
    }
    /** From the page, on the bridge thread, right before it imports, with the account the server has just confirmed and
     * whether the person agreed to it. Empty when the app no longer holds the file, made a later offer, keeps it for
     * another account or needs that agreement: then it must not. WAIT while another screen of the app is importing: later. */
    synchronized String take(String received,String document,String offer,String account,boolean agreed){
        Share share=offered(received,document,offer);String now=account==null?"":account.trim();
        if(share==null||now.isEmpty()||share.taken||SystemClock.elapsedRealtime()>=share.deadline)return "";
        if(!share.bound().isEmpty()&&!share.bound().equals(now)){loseAll();return "";}
        if((share.ask||share.bound().isEmpty())&&!agreed)return "";
        if(!IMPORTING.compareAndSet(null,this)){
            // Its time does not run while it cannot begin, and the other notice, to sign in, would mislead.
            share.cap=Math.max(share.cap,SystemClock.elapsedRealtime()+2*life);
            share.armed++;expireIn(share,Math.min(life,share.end-SystemClock.elapsedRealtime()));
            if(!share.blocked)main.post(()->listener.problem(ELSEWHERE));
            share.blocked=true;return WAIT;
        }
        share.owner=now;share.ask=false;share.epoch=epoch;
        share.taken=true;share.receipts.put(share.receipt=UUID.randomUUID().toString(),new Grant(share.id,document,now));
        expireIn(share,3*life);
        return share.receipt;
    }
    /** From the page: it cannot begin yet, because another import is open there or the server cannot be reached. Its time
     * starts again, up to the limit of an import, and the notice to sign in would mislead. Nothing is allowed by this. */
    synchronized boolean hold(String received,String document,String offer){
        Share share=offered(received,document,offer);long now=SystemClock.elapsedRealtime();
        if(share==null||share.taken||now>=share.deadline||now>=share.cap)return false;
        share.armed++;expireIn(share,Math.min(life,Math.min(share.cap,share.end)-now));
        return true;
    }
    /** The name and the size, only to the import that was allowed. */
    synchronized String describe(String received,String receipt,String document){
        Share share=granted(received,receipt,document);
        try{return share==null?"":new JSONObject().put("filename",share.name).put("size",share.data.length()).toString();}
        catch(JSONException impossible){return "";}
    }
    /** The next piece of the content, under the same conditions each time: a session that changed halfway gets no more. */
    synchronized String read(String received,String receipt,String document,String from){
        Share share=granted(received,receipt,document);int start;
        try{start=Integer.parseInt(from);}catch(NumberFormatException wrong){return "";}
        if(share==null||start<0||start>=share.data.length())return "";
        return share.data.substring(start,Math.min(share.data.length(),start+PIECE));
    }
    private Share granted(String received,String receipt,String document){
        Share share=held(received);
        return share!=null&&share.taken&&share.receipt.equals(receipt)&&share.epoch==epoch&&fromCurrentPage(document)
            &&SystemClock.elapsedRealtime()<share.deadline?share:null;
    }
    private Share offered(String received,String document,String offer){
        Share share=held(received);
        return share!=null&&!share.offer.isEmpty()&&share.offer.equals(offer)&&fromCurrentPage(document)?share:null;
    }
    /** From the page, on the bridge thread, once the roster was stored for the account of the receipt, with the mark of what
     * was read back from the storage. A page left behind may still say so: its receipt proves that it was given the file,
     * and what it stored is stored. It answers for that file, page and account only, also when the time was already over. */
    synchronized boolean acknowledge(String received,String receipt,String document,String account,String commit){
        Share share=held(received);
        Grant grant=share==null?null:share.receipts.get(receipt);boolean over=grant==null;
        if(over)grant=late.get(receipt);
        if(grant==null||!grant.matches(received,document,account)||commit==null||commit.trim().isEmpty())return false;
        if(over)late.remove(receipt);else release(share.id);
        main.post(()->{listener.confirmed();deliver();});
        return true;
    }
    /** From the page: the session changed, though not to another account. What was offered or allowed before is over. */
    synchronized boolean renew(String document){
        if(!fromCurrentPage(document))return false;
        epoch++;here="";
        for(Share share:waiting){share.ask=true;share.offer="";}
        // An import under way answers for itself, with its receipt: stored, or given back.
        if(!waiting.isEmpty()&&!waiting.peek().taken)sentTo=NONE;
        main.post(this::deliver);
        return true;
    }
    /** From the page: cancelled or unreadable, with its receipt; or not wanted, before taking it, with its offer. The
     * file is let go, without claiming success. A page left behind cannot: the one after it has the file. */
    synchronized boolean decline(String received,String proof){
        Share share=held(received);
        if(share==null||proof==null||proof.isEmpty()||!proof.equals(share.taken?share.receipt:share.offer))return false;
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
        // At once: no receipt or offer of the earlier account may answer after this.
        epoch++;here="";late.clear();
        if(!waiting.isEmpty())loseAll();
        return true;
    }
    private Share held(String received){
        Share share=waiting.peek();
        return share!=null&&received!=null&&share.id.equals(received.trim())?share:null;
    }
    /** The account changed: what waits behind was not shared by whoever is here now either. */
    private void loseAll(){
        for(Share share:waiting)forget(share);
        waiting.clear();late.clear();arm();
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
            waiting.clear();late.clear();sentTo=NONE;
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
        for(java.util.Map.Entry<String,?> old:kept.getAll().entrySet())if(!recent(old.getValue(),now,old.getKey().startsWith(OPEN)?4*LIFE:ANSWERED))edit.remove(old.getKey());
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
            lost|=recent(mark.getValue(),System.currentTimeMillis(),4*LIFE)&&(file.isEmpty()||!mark.getKey().startsWith(OPEN+hash(file)));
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
        return SETTLED.contains(key)||kept!=null&&recent(kept.getAll().get(hash(key)),System.currentTimeMillis(),ANSWERED);
    }
    private static boolean recent(Object time,long now,long limit){return time instanceof Long&&Math.abs(now-(Long)time)<=limit;}
    private SharedPreferences kept(){
        WebView web=page.get();
        return web==null?null:web.getContext().getSharedPreferences("shared_pdf_settled",Context.MODE_PRIVATE);
    }
    private static String hash(String key){
        try{return new java.math.BigInteger(1,java.security.MessageDigest.getInstance("SHA-256").digest(key.getBytes(java.nio.charset.StandardCharsets.UTF_8))).toString(16);}
        catch(java.security.NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
    }
}
