package com.crewcheck.agora;

import android.app.Activity;
import android.app.Application;
import android.app.Instrumentation;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.TextView;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Exercises Android's AppWidgetHost, the actual RemoteViews click and the resulting WebView. */
public final class AgoraHostSmoke extends Instrumentation {
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }

    @Override public void onStart() {
        var out = new Bundle();
        try {
            runSmoke();
            out.putString("stream", "\nAGORA_NATIVE_SMOKE_PASS: fixed clock, A → B → A, no unconfirmed pickup\n");
            finish(Activity.RESULT_OK, out);
        } catch (Throwable t) {
            out.putString("stream", "\n" + android.util.Log.getStackTraceString(t));
            finish(Activity.RESULT_CANCELED, out);
        }
    }

    private void runSmoke() throws Exception {
        var c = getTargetContext();
        var m = AppWidgetManager.getInstance(c);
        var component = new ComponentName(c, AgoraWidget.class);
        // A launcher cannot be the same top activity as the widget destination.
        var seed = startActivitySync(new Intent(c, AgoraHostActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        var pm = c.getPackageManager();
        var launcher = pm.getActivityInfo(seed.getComponentName(), 0);
        var target = pm.getActivityInfo(new ComponentName(c, PreviewActivity.class), 0);
        require(!launcher.exported && !launcher.taskAffinity.equals(target.taskAffinity),
            "test launcher must be private and have its own task");
        var host = new AppWidgetHost(seed, 9001);
        int a = host.allocateAppWidgetId(), b = host.allocateAppWidgetId();
        try {
            var size = new Bundle();
            size.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 200);
            require(m.bindAppWidgetIdIfAllowed(a, component, size), "bind A");
            require(m.bindAppWidgetIdIfAllowed(b, component, size), "bind B");
            long expired = System.currentTimeMillis() - 60 * 60_000L;
            require(AgoraWidget.prefs(c,a).edit().putInt("stage",0).putBoolean("weather",true)
                .putLong("start",expired).commit(), "save A");
            require(AgoraWidget.prefs(c,b).edit().putInt("stage",2).putBoolean("weather",false)
                .putBoolean("gate",false).putBoolean("pickup",false).putLong("start",expired).commit(), "save B");
            var views = new AppWidgetHostView[2];
            runOnMainSync(() -> {
                host.startListening();
                AgoraWidget.render(c,m,a);
                AgoraWidget.render(c,m,b);
                views[0] = host.createView(seed,a,m.getAppWidgetInfo(a));
                views[1] = host.createView(seed,b,m.getAppWidgetInfo(b));
                var layout = new android.widget.LinearLayout(seed);
                layout.setOrientation(android.widget.LinearLayout.VERTICAL);
                layout.addView(views[0],new android.widget.LinearLayout.LayoutParams(-1,0,1f));
                layout.addView(views[1],new android.widget.LinearLayout.LayoutParams(-1,0,1f));
                seed.addContentView(layout,new ViewGroup.LayoutParams(-1,-1));
            });
            waitForIdleSync();
            checkHost(views[0],views[1]);
            open(seed,views[0],a,"true","false","true");
            open(seed,views[1],b,"false","true","false");
            open(seed,views[0],a,"true","false","true");
        } finally {
            runOnMainSync(host::stopListening);
            host.deleteAppWidgetId(a);
            host.deleteAppWidgetId(b);
            runOnMainSync(seed::finish);
        }
    }

    private void checkHost(AppWidgetHostView a,AppWidgetHostView b) {
        var error = new AtomicReference<String>();
        runOnMainSync(() -> {
            TextView fixed = a.findViewById(R.id.event_clock);
            if (fixed == null || fixed.getVisibility()!=View.VISIBLE || fixed instanceof android.widget.Chronometer
                    || !fixed.getText().toString().matches(".+\\d{1,2}[:.]\\d{2}.*")) error.set("expired A has no fixed clock");
            if (a.findViewById(R.id.weather)==null || a.findViewById(R.id.weather).getVisibility()!=View.VISIBLE)
                error.set("A has no configured weather");
            if (b.findViewById(R.id.weather)==null || b.findViewById(R.id.weather).getVisibility()!=View.GONE)
                error.set("B inherited A weather");
            if (b.findViewById(R.id.event_clock)==null || b.findViewById(R.id.event_clock).getVisibility()!=View.GONE)
                error.set("unconfirmed B shows a time");
        });
        require(error.get()==null,error.get());
    }

    // One listener per tap. Resuming an old preview (including the previous A)
    // cannot satisfy a new one, even if it still has the expected widget ID.
    static final class PreviewLaunch implements Application.ActivityLifecycleCallbacks {
        private final CountDownLatch resumed = new CountDownLatch(1);
        private PreviewActivity created;
        private PreviewActivity shown;
        private int receivedId;

        @Override public void onActivityCreated(Activity activity, Bundle state) {
            if (activity instanceof PreviewActivity preview) created = preview;
        }
        @Override public void onActivityResumed(Activity activity) {
            if (shown == null && activity == created && !activity.isFinishing() && !activity.isDestroyed()) {
                shown = created;
                receivedId = activity.getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
                resumed.countDown();
            }
        }
        @Override public void onActivityStarted(Activity a) {}
        @Override public void onActivityPaused(Activity a) {}
        @Override public void onActivityStopped(Activity a) {}
        @Override public void onActivitySaveInstanceState(Activity a, Bundle s) {}
        @Override public void onActivityDestroyed(Activity a) {}

        PreviewActivity await(long timeoutMs) throws InterruptedException {
            require(resumed.await(timeoutMs, TimeUnit.MILLISECONDS), "tap did not open a fresh preview");
            return shown;
        }

        void assertId(int id) {
            require(receivedId == id, "wrong widget ID at resume: expected " + id + ", received " + receivedId);
        }
    }

    private void open(Activity seed,AppWidgetHostView host,int id,String wx,String hotel,String gate) throws Exception {
        var listener = new PreviewLaunch();
        var app = seed.getApplication();
        try {
            var point = new AtomicReference<int[]>();
            for (int i=0; i<40 && point.get()==null; i++) {
                runOnMainSync(() -> {
                    var card = host.findViewById(R.id.card);
                    var title = host.findViewById(R.id.title);
                    if (!seed.hasWindowFocus() || card == null || !card.isClickable()
                            || title == null || !title.isShown() || title.getWidth() <= 0 || title.getHeight() <= 0) return;
                    var xy = new int[2];
                    title.getLocationOnScreen(xy);
                    xy[0] += title.getWidth() / 2;
                    xy[1] += title.getHeight() / 2;
                    point.set(xy);
                });
                if (point.get()==null) SystemClock.sleep(100);
            }
            require(point.get()!=null,"widget card visible and test host focused");
            // Only a fresh preview created and resumed for this tap can satisfy the check.
            app.registerActivityLifecycleCallbacks(listener);
            long down = SystemClock.uptimeMillis();
            for (int action : new int[]{MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP}) {
                var event = MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,point.get()[0],point.get()[1],0);
                try { sendPointerSync(event); } finally { event.recycle(); }
            }
            var activity = listener.await(10_000);
            try {
                listener.assertId(id);
                require(activity.getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,-1)==id,
                    "correct widget ID delivered");
                String want = "\"" + wx + "|" + hotel + "|" + gate + "|true\"";
                String got = null;
                for(int i=0;i<30;i++){
                    var value=new AtomicReference<String>();
                    var ready=new CountDownLatch(1);
                    runOnMainSync(() -> {
                        var view=(ViewGroup) activity.findViewById(android.R.id.content);
                        if (!(view.getChildAt(0) instanceof WebView web)) { ready.countDown(); return; }
                        web.evaluateJavascript("(()=>{const e=id=>document.getElementById(id);"
                            + "if(!e('cfg-weather')||!e('cfg-gate'))return '';"
                            + "const h=e('state').textContent==='PERNOITE';"
                            + "return [e('cfg-weather').checked,h,e('cfg-gate').checked,"
                            + "!h||e('headline').textContent==='Traslado a confirmar'&&e('mobility').hidden].join('|')})()",
                            s -> {value.set(s);ready.countDown();});
                    });
                    require(ready.await(2, TimeUnit.SECONDS),"WebView script returned");
                    got=value.get();
                    if (want.equals(got)) break;
                    SystemClock.sleep(200);
                }
                require(want.equals(got),"preview state expected "+want+" but was "+got);
            } finally {
                runOnMainSync(activity::finish);
                waitForIdleSync();
            }
        } finally {app.unregisterActivityLifecycleCallbacks(listener);}
    }

    private static void require(boolean ok,String msg) { if(!ok) throw new AssertionError(msg); }
}
