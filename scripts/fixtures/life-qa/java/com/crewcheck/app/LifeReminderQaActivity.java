package com.crewcheck.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.content.Context;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.time.LocalDate;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;

/** Only in the isolated QA package, never in the app. Uses the real ledger, alarm and
 * receiver with synthetic text: no account, network, WebView or roster. */
public final class LifeReminderQaActivity extends Activity {
    private static final String CONTROL="TESTE · outro módulo";
    private TextView log;
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        if(!getPackageName().matches("com\\.crewcheck\\.app\\.lifeqa[0-9]{8,20}r[0-9]{1,5}")){finish();return;}
        LinearLayout list=new LinearLayout(this);list.setOrientation(LinearLayout.VERTICAL);list.setPadding(32,96,32,32);
        log=new TextView(this);log.setTextSize(16);log.setTextIsSelectable(true);
        button(list,"1. Permitir notificações",()->{if(android.os.Build.VERSION.SDK_INT>=33)requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},1);});
        button(list,"2. Programar lembrete do Life (3 min)",()->say(send("replace","hydration",3)));
        button(list,"3. Programar controle de outro módulo (4 min)",this::control);
        button(list,"4. Desativar lembretes do Life",()->say(send("cancel","hydration",0)));
        button(list,"5. Trocar de conta sintética",()->say("troca de conta: "+new NotificationLedgerAndroid(this).ledger().scope("qa-sintetica-"+System.nanoTime())));
        button(list,"Atualizar estado",()->say("estado"));
        list.addView(log);ScrollView scroll=new ScrollView(this);scroll.addView(list);setContentView(scroll);
        NotificationLedgerAndroid generic=new NotificationLedgerAndroid(this);
        if(generic.scope().isEmpty())generic.ledger().scope("qa-sintetica-A");
        say("Dados fictícios. Nada aqui usa sua conta ou escala.");
    }
    private void button(LinearLayout list,String text,Runnable action){
        Button b=new Button(this);b.setAllCaps(false);b.setText(text);b.setOnClickListener(v->{try{action.run();}catch(Exception e){say("erro: "+e.getClass().getSimpleName());}});list.addView(b);
    }
    private String send(String op,String kind,int minutes){
        try{
            LifeReminderLedger ledger=new LifeReminderAndroid(this).ledger();JSONObject state=new JSONObject(ledger.state());
            if(!state.getBoolean("available"))return "indisponível";
            String id=kind+":"+LocalDate.now()+":daily";JSONObject old=state.getJSONObject("records").optJSONObject(id);
            JSONObject request=new JSONObject().put("schemaVersion",1).put("op",op).put("context",state.getString("context")).put("id",id)
                .put("revision",old==null?1:old.getLong("revision")+1);
            if(op.equals("replace"))request.put("at",System.currentTimeMillis()+minutes*60_000L).put("title","TESTE · lembrete do Life").put("body","Aviso fictício do teste isolado.");
            return op+": "+new JSONObject(ledger.update(request.toString())).getString("status");
        }catch(Exception e){return "erro: "+e.getClass().getSimpleName();}
    }
    private void control(){
        long at=System.currentTimeMillis()+4*60_000L;String body="Este aviso DEVE chegar.",key=NotificationIdentity.key(CONTROL,body,at);
        boolean ok=new NotificationLedgerAndroid(this).ledger().schedule(key,at,epoch->{
            android.content.Intent intent=NotificationLedgerAndroid.envelope(this,key).putExtra("notificationKey",key).putExtra("notificationEpoch",epoch)
                .putExtra("scheduledAt",at).putExtra("title",CONTROL).putExtra("body",body);
            android.app.PendingIntent pending=android.app.PendingIntent.getBroadcast(this,0,intent,android.app.PendingIntent.FLAG_UPDATE_CURRENT|android.app.PendingIntent.FLAG_IMMUTABLE);
            ((AlarmManager)getSystemService(Context.ALARM_SERVICE)).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pending);
        });
        say("controle: "+(ok?"programado":"recusado"));
    }
    private void say(String message){
        StringBuilder out=new StringBuilder(message).append("\n\n");SimpleDateFormat clock=new SimpleDateFormat("HH:mm:ss",new Locale("pt","BR"));
        try{
            JSONObject records=new JSONObject(new LifeReminderAndroid(this).ledger().state()).optJSONObject("records");
            if(records!=null)for(Iterator<String> i=records.keys();i.hasNext();){String id=i.next();JSONObject r=records.getJSONObject(id);
                out.append(id).append(" · ").append(r.getString("phase")).append(" · ").append(clock.format(new Date(r.getLong("at")))).append('\n');}
        }catch(Exception e){out.append("estado indisponível");}
        out.append("Agora: ").append(clock.format(new Date()));log.setText(out);
    }
}
