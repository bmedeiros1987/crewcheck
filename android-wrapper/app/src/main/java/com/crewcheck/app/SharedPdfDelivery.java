package com.crewcheck.app;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayDeque;
import java.util.UUID;
import java.util.function.Supplier;

/** A PDF shared with the app, kept until the official CrewCheck page says, with the same id, that it was imported
 * or that it was not. Running the script is not an answer: the page may have changed, and then nothing ran. Each page
 * gets the file at most once; the next official page gets it again while there is no answer. A second file waits for
 * the first one: the page asks about one import at a time. After ten minutes without an answer a file is let go, here and in the page:
 * whoever uses the phone next must not be asked to import it. */
final class SharedPdfDelivery {
    interface Listener {
        void confirmed();
        void problem(String message);
    }
    static final String TOO_LARGE="PDF grande demais para a memória deste aparelho. Importe um arquivo menor.";
    static final String NOT_CONFIRMED="O PDF ainda não foi importado. Conclua a importação no CrewCheck. Se ela não aparecer, compartilhe de novo.";
    static final String NOT_IMPORTED="O PDF não foi importado. Se quiser tentar de novo, compartilhe outra vez.";
    static final String LOST="O PDF não chegou a ser importado. Compartilhe de novo.";
    private static final int NONE=-1;
    private static final long LIFE=10*60_000;
    private static final class Share {
        final String id="share_"+UUID.randomUUID(),name,data;
        /** Where a recreated screen would read the file again; null for a picked file, which it cannot. */
        Intent source;
        Share(String name,String data,Intent source){this.name=name;this.data=data;this.source=source;}
    }

    private final Supplier<WebView> page;
    private final long patience,life;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayDeque<Share> waiting=new ArrayDeque<>();
    private int current,sentTo=NONE;
    private boolean ready;

    SharedPdfDelivery(Supplier<WebView> page,long patience,Listener listener){this(page,patience,LIFE,listener);}
    SharedPdfDelivery(Supplier<WebView> page,long patience,long life,Listener listener){this.page=page;this.patience=patience;this.life=life;this.listener=listener;}

    synchronized boolean pending(){return !waiting.isEmpty();}

    void offer(String filename,String base64,Intent source){
        synchronized(this){
            // The same file shared again, as the notice suggests, is still one import.
            for(Share same:waiting)if(same.data.equals(base64)){
                if(same.source!=source)forget(same);
                same.source=source;return;
            }
            Share share=new Share(filename,base64,source);
            waiting.add(share);
            // Only the id: the file must not stay in memory after its answer.
            String id=share.id;
            main.postDelayed(()->{if(find(id)!=null)listener.problem(NOT_CONFIRMED);},patience);
            main.postDelayed(()->expire(id),life);
        }
        deliver();
    }
    synchronized void pageStarted(){current++;ready=false;}
    /** An official page finished loading. */
    void pageReady(){synchronized(this){ready=true;}deliver();}
    /** Never before an official page is ready: a blank page could only refuse a large file. */
    private void deliver(){
        WebView web=page.get();Share share;int to;
        synchronized(this){
            share=waiting.peek();
            if(web==null||!ready||share==null||sentTo==current)return;
            to=sentTo=current;
        }
        try{
            String about=new JSONObject().put("ok",true).put("filename",share.name).put("sourceFileName",share.name).put("shareId",share.id).toString();
            // concat allocates each result once at its exact size; a builder would hold more copies of a large file.
            String script=(CrewCheckGuardedWebView.onlyHere(web.getContext())+"(function(){var payload="+about+";payload.dataBase64=\"").concat(share.data)
                .concat("\";window.__crewcheckPendingNativePdf=payload;setTimeout(function(){if(window.__crewcheckPendingNativePdf===payload)delete window.__crewcheckPendingNativePdf;},"+life+");window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return true;})();"+CrewCheckGuardedWebView.END);
            web.evaluateJavascript(script,ran->{if(!"true".equals(ran))notDelivered(share,to);});
        }catch(OutOfMemoryError tooLarge){
            if(release(share.id)){listener.problem(TOO_LARGE);main.post(this::deliver);}
        }catch(JSONException|RuntimeException failed){notDelivered(share,to);}
    }
    /** From the page, on the bridge thread, once the roster was imported. */
    boolean acknowledge(String received){
        if(received==null||!release(received.trim()))return false;
        main.post(()->{listener.confirmed();deliver();});
        return true;
    }
    /** From the page: cancelled, unreadable or no longer allowed. The file is let go, without claiming success. */
    boolean decline(String received){
        if(received==null||!release(received.trim()))return false;
        main.post(()->{listener.problem(NOT_IMPORTED);deliver();});
        return true;
    }
    /** The screen is going away: say so if a file was still waiting, unless the next screen reads it again from its intent. */
    void abandon(Intent next){
        boolean lost=false;
        synchronized(this){
            for(Share share:waiting)if(share.source==null||share.source!=next){forget(share);lost=true;}
            waiting.clear();sentTo=NONE;
        }
        if(lost)listener.problem(LOST);
    }
    private synchronized Share find(String id){for(Share share:waiting)if(share.id.equals(id))return share;return null;}
    private void expire(String id){
        synchronized(this){
            Share share=find(id);if(share==null)return;
            if(waiting.peek()==share)sentTo=NONE;
            forget(share);waiting.remove(share);
        }
        listener.problem(LOST);deliver();
    }
    private synchronized void notDelivered(Share share,int to){if(waiting.peek()==share&&sentTo==to)sentTo=NONE;}
    private synchronized boolean release(String share){
        if(waiting.isEmpty()||!waiting.peek().id.equals(share))return false;
        forget(waiting.remove());sentTo=NONE;return true;
    }
    /** At once, on the calling thread: a screen recreated right after must not find the same share again. */
    private static void forget(Share share){if(share.source!=null)share.source.setAction(Intent.ACTION_MAIN);}
}
