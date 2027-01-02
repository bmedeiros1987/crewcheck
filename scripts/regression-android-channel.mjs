// Run from the repository root with JDK 17. Only the Android APIs are simulated.
// No emulator, APK, network, audio, real permissions or user data are involved.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

const sources = 'android-wrapper/app/src/main/java/com/crewcheck/app';
const activity = fs.readFileSync(path.join(sources, 'MainActivity.java'), 'utf8');

// Compile the actual Java methods in a minimal Context. There is intentionally
// no permission prompt, UI queue or Toast API that could hide a posting failure.
function method(signature) {
  const start = activity.search(signature);
  assert.notEqual(start, -1, 'Missing Java method ' + signature);
  const text = activity.slice(start);
  let depth = 0;
  for (const token of text.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}]/g)) {
    if (token[0] === '{') depth++;
    if (token[0] === '}' && --depth === 0) return text.slice(0, token.index + 1);
  }
  assert.fail('Unterminated Java method ' + signature);
}
const show = method(/private\s+boolean\s+showCrewCheckNotification\s*\(/);
const notify = method(/public\s+boolean\s+notify\s*\(/);
const settings = method(/public\s+boolean\s+openNotificationChannelSettings\s*\(/);

// Exercise the injected WebView wrapper itself. Only an active user gesture
// may reach the synthetic bridge, and a refusal must propagate to the caller.
const wrapper = activity.match(/"(window\.CrewCheckNative\.openNotificationChannelSettings=[^"\r\n]+)"/)?.[1];
assert.ok(wrapper, 'Missing channel settings wrapper');
const navigator = {};
let calls = 0;
let accepted = true;
const window = { CrewCheckNative: {} };
const AndroidCrewCheckNative = { openNotificationChannelSettings() { calls++; return accepted; } };
vm.runInNewContext(wrapper, { window, navigator, AndroidCrewCheckNative }, { timeout: 1000 });
const open = window.CrewCheckNative.openNotificationChannelSettings;
for (const activation of [undefined, { isActive: false }, { isActive: 'true' }]) {
  navigator.userActivation = activation;
  assert.ok(!open());
  assert.equal(calls, 0, 'settings launched without a gesture');
}
navigator.userActivation = { isActive: true };
assert.equal(open(), true);
assert.equal(calls, 1);
accepted = false;
assert.equal(open(), false);
assert.equal(calls, 2);

// The Android host may replace CrewCheckPremium after React has loaded.
// Exercise the injected functions, including the separate Life opt-in on legacy devices.
const injected = activity.match(/"(window\.CrewCheckNative=\{openExternal:[^"\r\n]+)"/)?.[1];
assert.ok(injected);
let choice = '0', submits = 0;
const localStorage = { getItem(key) {
  if (key !== 'crewcheck_device_notifications') throw Error('unexpected storage access');
  if (choice === 'unavailable') throw Error('unavailable');
  return choice;
} };
AndroidCrewCheckNative.notify = AndroidCrewCheckNative.scheduleNotification = () => { submits++; return true; };
vm.runInNewContext(injected, { window, AndroidCrewCheckNative, localStorage }, { timeout: 1000 });
for (choice of ['0', 'unknown', 'unavailable', '', null, '1']) {
  const before = submits;
  assert.equal(window.CrewCheckNative.notify('Synthetic',''), choice === '1');
  assert.equal(window.CrewCheckNative.scheduleNotification('Synthetic','',123), choice === '1' || choice === null);
  assert.equal(submits - before, choice === '1' ? 2 : choice === null ? 1 : 0);
}

const fixtures = {
  'android.Manifest': `public final class Manifest {
    public static class permission { public static final String POST_NOTIFICATIONS = "POST_NOTIFICATIONS"; }
  }`,
  'android.R': `public class R { public static class drawable { public static final int ic_dialog_info=1; } }`,
  'android.os.Build': `public final class Build {
    public static class VERSION { public static int SDK_INT=36; }
    public static class VERSION_CODES { public static final int N=24, O=26, P=28, TIRAMISU=33; }
  }`,
  'android.content.pm.PackageManager': `public class PackageManager { public static final int PERMISSION_GRANTED=0; }`,
  'android.net.Uri': `public record Uri(String value) {
    public static final Uri EMPTY=new Uri("");
    public static Uri parse(String value) { return new Uri(value); }
    public String toString() { return value; }
  }`,
  'android.media.AudioAttributes': `public class AudioAttributes {
    public static final int USAGE_NOTIFICATION=5, CONTENT_TYPE_SONIFICATION=4;
    public static class Builder {
      public Builder setUsage(int usage) { return this; }
      public Builder setContentType(int type) { return this; }
      public AudioAttributes build() { return new AudioAttributes(); }
    }
  }`,
  'android.content.res.Resources': `public class Resources {
    public boolean available;
    public int getIdentifier(String name, String type, String pkg) {
      if (!"crewcheck_high_low".equals(name) || !"raw".equals(type) || !"com.crewcheck.app".equals(pkg))
        throw new AssertionError("wrong resource lookup");
      return available ? 42 : 0;
    }
  }`,
  'android.provider.Settings': `public class Settings {
    public static final String ACTION_CHANNEL_NOTIFICATION_SETTINGS="channel-settings",
      ACTION_APP_NOTIFICATION_SETTINGS="app-settings", EXTRA_CHANNEL_ID="channel", EXTRA_APP_PACKAGE="package";
  }`,
  'android.content.Intent': `import android.net.Uri;
    import java.util.*;
    public class Intent {
      public static final int FLAG_ACTIVITY_SINGLE_TOP=1, FLAG_ACTIVITY_CLEAR_TOP=2, FLAG_ACTIVITY_NEW_TASK=4;
      public String action;
      public Map<String,String> extras=new HashMap<>();
      public Intent(String action) { this.action=action; }
      public Intent(Context c, Class<?> type) {}
      public Intent addFlags(int flags) { return this; }
      public Intent setData(Uri uri) { return this; }
      public Intent putExtra(String key,String value) { extras.put(key,value); return this; }
    }`,
  'android.content.SharedPreferences': `import java.util.*;
    public class SharedPreferences {
      private final Map<String,Object> data=new HashMap<>();
      public Map<String,Object> getAll() { return new HashMap<>(data); }
      public String getString(String k, String fallback) { return (String)data.getOrDefault(k,fallback); }
      public Editor edit() { return new Editor(); }
      public class Editor {
        public Editor putString(String k,String v) { data.put(k,v); return this; }
        public Editor putLong(String k,long v) { data.put(k,v); return this; }
        public Editor remove(String k) { data.remove(k); return this; }
        public boolean commit() { return true; }
      }
    }`,
  'android.content.Context': `import android.app.NotificationManager;
    import android.content.res.Resources;
    import java.util.*;
    public class Context {
      public static final String NOTIFICATION_SERVICE="notifications", ALARM_SERVICE="alarm";
      public static final int MODE_PRIVATE=0;
      public NotificationManager manager=new NotificationManager();
      public boolean permission=true;
      public final List<Intent> attempts=new ArrayList<>();
      public final Set<String> unavailable=new HashSet<>();
      private final Resources resources=new Resources();
      private final SharedPreferences prefs=new SharedPreferences();
      public Object getSystemService(String key) { return NOTIFICATION_SERVICE.equals(key) ? manager : null; }
      public Context getApplicationContext() { return this; }
      public String getPackageName() { return "com.crewcheck.app"; }
      public Resources getResources() { return resources; }
      public SharedPreferences getSharedPreferences(String name,int mode) { return prefs; }
      public int checkSelfPermission(String name) {
        if (!android.Manifest.permission.POST_NOTIFICATIONS.equals(name)) throw new AssertionError("unexpected permission");
        return permission ? 0 : -1;
      }
      public void startActivity(Intent intent) {
        attempts.add(intent);
        if (unavailable.contains(intent.action)) throw new IllegalStateException("settings unavailable");
      }
    }`,
  'android.app.NotificationChannel': `import android.media.AudioAttributes;
    import android.net.Uri;
    public class NotificationChannel {
      private final String id;
      public int importance;
      public String group;
      private Uri sound;
      public int writes;
      public NotificationChannel(String id, CharSequence name, int level) { this.id=id; importance=level; }
      public String getId() { return id; }
      public int getImportance() { return importance; }
      public String getGroup() { return group; }
      public Uri getSound() { return sound; }
      public void setSound(Uri value, AudioAttributes attributes) { sound=value; writes++; }
      public void setDescription(String text) { writes++; }
    }`,
  'android.app.NotificationChannelGroup': `public record NotificationChannelGroup(boolean isBlocked) {}`,
  'android.app.AlarmManager': `public class AlarmManager { public void cancel(PendingIntent pi) {} }`,
  'android.app.PendingIntent': `import android.content.*;
    public class PendingIntent {
      public static final int FLAG_UPDATE_CURRENT=1, FLAG_IMMUTABLE=2, FLAG_NO_CREATE=4;
      public static PendingIntent getActivity(Context c,int id,Intent intent,int flags) { return new PendingIntent(); }
      public static PendingIntent getBroadcast(Context c,int id,Intent intent,int flags) { return null; }
      public void cancel() {}
    }`,
  'android.app.Notification': `import android.content.Context;
    public class Notification {
      public static final int VISIBILITY_PRIVATE=0;
      public int visibility=1;
      public String channel;
      public String getChannelId() { return channel; }
      public static class BigTextStyle { public BigTextStyle bigText(CharSequence text) { return this; } }
      public static class Builder {
        private final Notification value=new Notification();
        public Builder(Context c,String channel) { value.channel=channel; }
        public Builder(Context c) {}
        public Builder setContentTitle(CharSequence s) { return this; }
        public Builder setContentText(CharSequence s) { return this; }
        public Builder setStyle(BigTextStyle style) { return this; }
        public Builder setSmallIcon(int icon) { return this; }
        public Builder setContentIntent(PendingIntent intent) { return this; }
        public Builder setAutoCancel(boolean auto) { return this; }
        public Builder setVisibility(int v) { value.visibility=v; return this; }
        public Notification build() { return value; }
      }
    }`,
  'android.service.notification.StatusBarNotification': `public record StatusBarNotification(String getTag, int getId, android.app.Notification getNotification) {}`,
  'android.app.NotificationManager': `import android.service.notification.StatusBarNotification;
    import java.util.*;
    public class NotificationManager {
      public static final int IMPORTANCE_NONE=0, IMPORTANCE_LOW=2, IMPORTANCE_DEFAULT=3, IMPORTANCE_HIGH=4;
      public NotificationChannel channel;
      public NotificationChannelGroup group;
      public boolean enabled=true, reject, failCreate, dropAfterAcceptance, blockWhileLocked;
      public int creates, calls;
      public Object expectedLock;
      public final Map<String,Notification> active=new HashMap<>();
      public final Map<Integer,Notification> legacy=new HashMap<>();
      public boolean areNotificationsEnabled() { return enabled && !(blockWhileLocked && Thread.holdsLock(expectedLock)); }
      public NotificationChannel getNotificationChannel(String id) {
        return channel!=null && id.equals(channel.getId()) ? channel : null;
      }
      public NotificationChannelGroup getNotificationChannelGroup(String key) {
        if (!"group".equals(key)) throw new AssertionError("wrong group");
        return group;
      }
      public void createNotificationChannel(NotificationChannel value) {
        creates++;
        if (failCreate) throw new IllegalStateException("create unavailable");
        channel=value;
      }
      public void notify(String tag,int id,Notification notification) {
        if (!Thread.holdsLock(expectedLock)) throw new AssertionError("not serialized with cancellation");
        calls++;
        if (reject) throw new SecurityException("post unavailable");
        if (id!=0 || tag==null) throw new AssertionError("uncancellable notice");
        if (!dropAfterAcceptance) active.put(tag,notification);
      }
      public StatusBarNotification[] getActiveNotifications() {
        List<StatusBarNotification> result=new ArrayList<>();
        active.forEach((t,n)->result.add(new StatusBarNotification(t,0,n)));
        legacy.forEach((i,n)->result.add(new StatusBarNotification(null,i,n)));
        return result.toArray(StatusBarNotification[]::new);
      }
      public void cancel(int id) { legacy.remove(id); }
      public void cancel(String tag,int id) { if(id==0) active.remove(tag); }
    }`,
  'com.crewcheck.app.MainActivity': `import android.app.*;
    import android.content.*;
    import android.net.Uri;
    import android.os.Build;
    import static android.app.NotificationManager.*;
    import static android.provider.Settings.*;

    // Used only as a component class in NotificationLedgerAndroid.envelope.
    class CrewCheckNotificationReceiver {}
    public class MainActivity extends Context {
      ${show}
      public class CrewCheckNativeBridge {
        ${notify}
        ${settings}
      }
      private final CrewCheckNativeBridge bridge=new CrewCheckNativeBridge();
      private static final String ID="crewcheck_alerts";
      private static int checks;
      MainActivity() { manager.expectedLock=NotificationLedger.LOCK; }

      static void check(boolean value,String label) {
        if (!value) throw new AssertionError(label);
        checks++;
      }
      boolean post() { return bridge.notify("Synthetic title","Synthetic body"); }
      void denied(String reason) {
        int before=manager.calls;
        check(!post(), reason + " refused");
        check(manager.calls==before && attempts.isEmpty(), reason + " no submission or settings");
      }
      static void creation() {
        MainActivity a=new MainActivity();
        NotificationManager m=a.manager;
        check(CrewCheckAlertChannel.ensure(a)==null && m.creates==0,"no raw file: no channel");
        check(!CrewCheckAlertChannel.soundEnabled(null),"absent channel has no sound");
        a.denied("missing raw resource");
        a.getResources().available=true;
        NotificationChannel created=CrewCheckAlertChannel.ensure(a);
        check(created!=null && ID.equals(created.getId()),"shipping channel identity");
        check(created.getImportance()==IMPORTANCE_HIGH,"initial importance");
        check("android.resource://com.crewcheck.app/raw/crewcheck_high_low".equals(created.getSound().toString()),
              "stable raw resource URI");
        check(CrewCheckAlertChannel.soundEnabled(created),"configured channel reports sound");
        check(CrewCheckAlertChannel.ensure(a)==created && m.creates==1,"one creation across repeated checks");

        MainActivity failing=new MainActivity();
        failing.getResources().available=true;
        failing.manager.failCreate=true;
        failing.denied("creation exception");
        failing.manager=null;
        check(!failing.post(),"missing manager");
      }
      static void preserve(Uri sound,int level,boolean audible) {
        MainActivity a=new MainActivity();
        NotificationChannel existing=new NotificationChannel(ID,"Existing",level);
        existing.setSound(sound,null);
        a.manager.channel=existing;
        int writes=existing.writes;
        for (boolean resource : new boolean[]{false,true}) {
          a.getResources().available=resource;
          check(CrewCheckAlertChannel.ensure(a)==existing,"reuse channel after update");
          check(CrewCheckAlertChannel.soundEnabled(existing)==audible,"respect user sound and importance");
          check(a.post()==(level!=IMPORTANCE_NONE),"visual delivery eligibility independent of mute");
          check(a.manager.creates==0 && existing.writes==writes && existing.getSound()==sound
                && existing.getImportance()==level,"no override or recreation");
        }
      }
      static void delivery() {
        MainActivity a=new MainActivity();
        NotificationManager m=a.manager;
        a.getResources().available=true;
        a.permission=false;
        a.denied("Android 13+ permission");
        a.permission=true;
        m.enabled=false;
        a.denied("app blocked");
        m.enabled=true;
        NotificationChannel c=CrewCheckAlertChannel.ensure(a);
        c.importance=IMPORTANCE_NONE;
        a.denied("channel OFF");
        c.importance=IMPORTANCE_HIGH;
        c.group="group";
        m.group=new NotificationChannelGroup(true);
        a.denied("group blocked");
        Build.VERSION.SDK_INT=26;
        a.permission=false;
        check(CrewCheckAlertChannel.canPost(a),"API 26 does not require API 28 group or API 33 permission");
        Build.VERSION.SDK_INT=36;
        a.permission=true;
        m.group=new NotificationChannelGroup(false);
        m.blockWhileLocked=true;
        a.denied("app blocked by final check");
        m.blockWhileLocked=false;
        m.reject=true;
        check(!a.post() && m.calls==1 && m.active.isEmpty(),"notify exception reaches the bridge");
        m.reject=false;
        m.dropAfterAcceptance=true;
        check(a.post() && m.calls==2 && m.active.isEmpty(),"submission alone is not a delivery receipt");
        m.dropAfterAcceptance=false;
        check(a.attempts.isEmpty(),"no implicit settings launch");

        NotificationLedger ledger=new NotificationLedgerAndroid(a).ledger();
        check(ledger.scope("synthetic-A"),"first scope");
        check(a.post() && a.post() && m.active.size()==2,"distinct immediate submissions");
        m.active.forEach((tag,n)->{
          check(tag.startsWith(NotificationLedgerAndroid.TAG) && !tag.contains("Synthetic"),"opaque cleanup tag");
          check(ID.equals(n.channel) && n.visibility==Notification.VISIBILITY_PRIVATE,"private notification on shipping channel");
        });
        m.active.put("unrelated",new Notification());
        m.legacy.put(42,new Notification.Builder(a,ID).build());
        m.legacy.put(43,new Notification.Builder(a,"app-update").build());
        m.legacy.put(100000,new Notification.Builder(a,ID).build());
        // Hold the lock so the older request has entered the bridge but cannot post yet.
        boolean[] stale={true};
        Thread waiting=new Thread(()->stale[0]=a.post());
        synchronized(NotificationLedger.LOCK) {
          waiting.start();
          long deadline=System.nanoTime()+2_000_000_000L;
          while(waiting.getState()!=Thread.State.BLOCKED && System.nanoTime()<deadline) Thread.yield();
          check(waiting.getState()==Thread.State.BLOCKED,"in-flight synthetic request waiting");
          check(ledger.scope("synthetic-B"),"scope switch");
        }
        try { waiting.join(2000); } catch(InterruptedException e){throw new AssertionError(e);}
        check(!waiting.isAlive() && !stale[0],"in-flight old account request refused after scope change");
        check(!m.legacy.containsKey(42) && m.legacy.size()==2,"remove only legacy immediate ids in shipping channel");
        check(m.active.size()==1 && m.active.containsKey("unrelated"),"switch removes only owned notices");
        check(a.post() && ledger.scope("") && m.active.size()==1 && m.active.containsKey("unrelated"),
              "logout removes the immediate notice");
      }
      static void shortcut() {
        MainActivity a=new MainActivity();
        a.getResources().available=true;
        check(a.bridge.openNotificationChannelSettings(),"app settings when no channel exists");
        check(a.manager.creates==0 && a.attempts.size()==1,"shortcut never creates a missing channel");
        Intent app=a.attempts.get(0);
        check(ACTION_APP_NOTIFICATION_SETTINGS.equals(app.action)
              && a.getPackageName().equals(app.extras.get(EXTRA_APP_PACKAGE)),"app destination");
        a.attempts.clear();
        CrewCheckAlertChannel.ensure(a).importance=IMPORTANCE_NONE;
        check(a.bridge.openNotificationChannelSettings() && a.attempts.size()==1,"channel settings even when muted");
        Intent channel=a.attempts.get(0);
        check(ACTION_CHANNEL_NOTIFICATION_SETTINGS.equals(channel.action)
              && ID.equals(channel.extras.get(EXTRA_CHANNEL_ID))
              && a.getPackageName().equals(channel.extras.get(EXTRA_APP_PACKAGE)),"channel destination");
        a.attempts.clear();
        a.manager.enabled=false;
        check(a.bridge.openNotificationChannelSettings() && a.attempts.size()==1
              && ACTION_APP_NOTIFICATION_SETTINGS.equals(a.attempts.get(0).action),"app blocked: app settings");
        a.manager.enabled=true;
        a.attempts.clear();
        a.unavailable.add(ACTION_CHANNEL_NOTIFICATION_SETTINGS);
        check(a.bridge.openNotificationChannelSettings() && a.attempts.size()==2
              && ACTION_CHANNEL_NOTIFICATION_SETTINGS.equals(a.attempts.get(0).action)
              && ACTION_APP_NOTIFICATION_SETTINGS.equals(a.attempts.get(1).action),"OEM app fallback");
        a.unavailable.add(ACTION_APP_NOTIFICATION_SETTINGS);
        check(!a.bridge.openNotificationChannelSettings(),"both settings actions unavailable");
      }
      public static void main(String[] args) {
        creation();
        preserve(null,IMPORTANCE_HIGH,false);
        preserve(Uri.EMPTY,IMPORTANCE_HIGH,false);
        Uri custom=Uri.parse("content://fixture/user-sound");
        preserve(custom,IMPORTANCE_DEFAULT,true);
        preserve(custom,IMPORTANCE_LOW,false);
        preserve(custom,IMPORTANCE_NONE,false);
        delivery();
        shortcut();
        System.out.println("PASS Android channel: "+checks+" JVM assertions plus WebView gesture checks (synthetic APIs only)");
      }
    }`,
};

const output = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-alert-channel-'));
try {
  const files = Object.entries(fixtures).map(([name, source]) => {
    const file = path.join(output, ...name.split('.')) + '.java';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'package ' + name.slice(0, name.lastIndexOf('.')) + ';\n' + source + '\n');
    return file;
  });
  for (const name of ['CrewCheckAlertChannel', 'NotificationLedgerAndroid', 'NotificationLedger', 'NotificationIdentity', 'NotificationTiming']) {
    files.push(path.join(sources, name + '.java'));
  }
  const java = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
    : 'java';
  function run(args) {
    const result = spawnSync(java, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  }
  run(['com.sun.tools.javac.Main', '--release', '17', '-encoding', 'UTF-8', '-proc:none', '-cp', output, '-d', output, ...files]);
  process.stdout.write(run(['-cp', output, 'com.crewcheck.app.MainActivity']));
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
