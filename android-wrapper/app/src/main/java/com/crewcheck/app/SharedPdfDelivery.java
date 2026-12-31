package com.crewcheck.app;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.UUID;
import java.util.function.Supplier;

/** A PDF shared with the app, kept until the official CrewCheck page says, with the same id, that it was imported
 * or that it was not. Running the script is not an answer: the page may have changed, and then nothing ran. Each page
 * gets the file at most once; the next official page gets it again while there is no answer. */
final class SharedPdfDelivery {
    interface Listener {
        /** The file was let go, for whatever reason. Comes before the message that explains it. */
        void settled();
        void confirmed();
        void problem(String message);
    }
    static final String TOO_LARGE="PDF grande demais para a memória deste aparelho. Importe um arquivo menor.";
    static final String NOT_CONFIRMED="O PDF ainda não foi importado. Conclua a importação no CrewCheck. Se ela não aparecer, compartilhe de novo.";
    static final String NOT_IMPORTED="O PDF não foi importado. Se quiser tentar de novo, compartilhe outra vez.";
    static final String REPLACED="O PDF anterior ainda não tinha sido importado. Vou usar o novo.";
    static final String LOST="O PDF não chegou a ser importado. Compartilhe de novo.";
    private static final int NONE=-1;

    private final Supplier<WebView> page;
    private final long patience;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private String id,name,data;
    private int current,sentTo=NONE;
    private boolean ready;

    SharedPdfDelivery(Supplier<WebView> page,long patience,Listener listener){this.page=page;this.patience=patience;this.listener=listener;}

    synchronized boolean pending(){return data!=null;}

    void offer(String filename,String base64){
        String offered="share_"+UUID.randomUUID();
        boolean replaced;
        synchronized(this){replaced=data!=null;id=offered;name=filename;data=base64;sentTo=NONE;}
        if(replaced)listener.problem(REPLACED);
        main.postDelayed(()->{if(waitingFor(offered))listener.problem(NOT_CONFIRMED);},patience);
        deliver();
    }
    synchronized void pageStarted(){current++;ready=false;}
    /** An official page finished loading. */
    void pageReady(){synchronized(this){ready=true;}deliver();}
    /** Never before an official page is ready: a blank page could only refuse a large file. */
    private void deliver(){
        WebView web=page.get();String sending,filename,file;int to;
        synchronized(this){
            if(web==null||!ready||data==null||sentTo==current)return;
            sending=id;filename=name;file=data;to=sentTo=current;
        }
        try{
            String about=new JSONObject().put("ok",true).put("filename",filename).put("sourceFileName",filename).put("shareId",sending).toString();
            // concat allocates each result once at its exact size; a builder would hold more copies of a large file.
            String script=(CrewCheckGuardedWebView.onlyHere(web.getContext())+"(function(){var payload="+about+";payload.dataBase64=\"").concat(file)
                .concat("\";window.__crewcheckPendingNativePdf=payload;window.dispatchEvent(new CustomEvent('crewcheck:native-pdf',{detail:payload}));return true;})();"+CrewCheckGuardedWebView.END);
            web.evaluateJavascript(script,ran->{if(!"true".equals(ran))notDelivered(sending,to);});
        }catch(OutOfMemoryError tooLarge){
            if(release(sending)){listener.settled();listener.problem(TOO_LARGE);}
        }catch(JSONException|RuntimeException failed){notDelivered(sending,to);}
    }
    /** From the page, on the bridge thread, once the roster was imported. */
    boolean acknowledge(String received){
        if(received==null||!release(received.trim()))return false;
        main.post(()->{listener.settled();listener.confirmed();});
        return true;
    }
    /** From the page: cancelled, unreadable or no longer allowed. The file is let go, without claiming success. */
    boolean decline(String received){
        if(received==null||!release(received.trim()))return false;
        main.post(()->{listener.settled();listener.problem(NOT_IMPORTED);});
        return true;
    }
    /** The screen is going away: say so if a file was still waiting. */
    void abandon(boolean tell){
        String waiting;synchronized(this){waiting=id;}
        if(release(waiting)&&tell)listener.problem(LOST);
    }
    private synchronized boolean waitingFor(String share){return data!=null&&id.equals(share);}
    private synchronized void notDelivered(String share,int to){if(waitingFor(share)&&sentTo==to)sentTo=NONE;}
    private synchronized boolean release(String share){
        if(data==null||!id.equals(share))return false;
        id=name=data=null;sentTo=NONE;return true;
    }
}
