package com.crewcheck.app;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import java.io.*;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** Test-only filesystem underneath the real journal and durable authority codecs.
 * The Android platform, its permissions and delivery are not simulated as real receipts. */
final class StayAlarmDiskRecoveryFixture extends ContextWrapper {
    private final Path folder;
    StayAlarmDiskRecoveryFixture(String directory) {
        super(null);
        folder = Path.of(directory);
        if (!Files.isDirectory(folder)) throw new IllegalArgumentException("disposable directory required");
    }
    @Override public Context getApplicationContext() { return this; }
    @Override public ApplicationInfo getApplicationInfo() { return new ApplicationInfo(); }
    @Override public String getPackageName() { return "synthetic.editor.fixture"; }

    @Override public SharedPreferences getSharedPreferences(String name, int mode) {
        if (!name.matches("crewcheck_stay_alarm_(journal|durable_authority)_v1") || mode!=MODE_PRIVATE)
            throw new AssertionError("Unexpected storage scope");
        Path path=folder.resolve(name+".properties");
        return (SharedPreferences) Proxy.newProxyInstance(getClassLoaderForTest(),new Class<?>[]{SharedPreferences.class},
            (proxy,method,args)->{
                Properties data=new Properties();
                if (Files.exists(path)) try (InputStream in=Files.newInputStream(path)) {data.load(in);}
                switch (method.getName()) {
                    case "getAll": return new HashMap<>(data);
                    case "contains": return data.containsKey(args[0]);
                    case "getString": return data.getOrDefault(args[0],args[1]);
                    case "getBoolean": return data.containsKey(args[0]) ? Boolean.valueOf(data.getProperty((String)args[0])) : args[1];
                    case "getLong": return data.containsKey(args[0]) ? Long.valueOf(data.getProperty((String)args[0])) : args[1];
                    case "edit": return edit(path,data);
                    default: throw new AssertionError("Unexpected storage read");
                }
            });
    }
    private static ClassLoader getClassLoaderForTest(){return StayAlarmDiskRecoveryFixture.class.getClassLoader();}
    private static SharedPreferences.Editor edit(Path path,Properties data) {
        return (SharedPreferences.Editor) Proxy.newProxyInstance(getClassLoaderForTest(),new Class<?>[]{SharedPreferences.Editor.class},
            (proxy,method,args)->{
                switch(method.getName()) {
                    case "putBoolean": case "putLong": case "putString":
                        data.setProperty((String)args[0],String.valueOf(args[1]));return proxy;
                    case "remove": data.remove(args[0]);return proxy;
                    case "commit":
                        Path pending=path.resolveSibling(path.getFileName()+".tmp");
                        try(OutputStream out=Files.newOutputStream(pending)){data.store(out,null);}
                        Files.move(pending,path,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                        return true;
                    default: throw new AssertionError("Unexpected storage write");
                }
            });
    }
    public static void main(String[] args) throws Exception {
        if (StayAlarmHostAndroid.PREPARED_HOST_ENABLED || StayAlarmHostAndroid.PREPARED_OVERNIGHT_LEASE_ENABLED)
            throw new AssertionError("Production must remain OFF");
        StayAlarmDiskRecoveryFixture context=new StayAlarmDiskRecoveryFixture(args[0]);
        if (StayAlarmHostAndroid.testHostEnabled(context)) throw new AssertionError("No host enabled");
        JSONObject input=new JSONObject(new String(System.in.readAllBytes(),StandardCharsets.UTF_8));
        JSONArray callbacks=input.getJSONArray("callbacks"), attempts=new JSONArray(), replacements=new JSONArray();
        class FakeDevice implements StayAlarmEngine.Device {
            long at=1900000000000L;
            public long now(){return at;}
            public boolean permitted(){return input.optBoolean("permitted",true);}
            public void replace(StayAlarmEngine.Record r){replacements.put(r.event);}
            public void cancel(String key){}
            public void notify(StayAlarmEngine.Record r){attempts.put(r.event);}
        }
        FakeDevice device=new FakeDevice();
        StayAlarmAndroid journal=new StayAlarmAndroid(context);
        StayAlarmDurableAuthority durable=StayAlarmDurableAuthorityAndroid.open(context);
        // Read before recover(), which can renew a grant while replacing an alarm.
        long restoredDeadline=context.getSharedPreferences(StayAlarmPhysicalFixture.authorityName(context),MODE_PRIVATE)
            .getLong("expiresAt",0);
        StayAlarmEngine engine=new StayAlarmEngine(journal,device,new StayAlarmCompositeOwner(null,durable));
        // No editor, re-authentication or volatile host survives in this process.
        if (input.optBoolean("revoke",false) && !StayAlarmHostAndroid.revokeLocal(
                new StayAlarmSessionHost(true,device::now,(o,e,expiry)->{}),durable,null,null))
            throw new AssertionError("Offline revocation failed");
        engine.recover(false);
        JSONObject states=new JSONObject();
        for (int i=0;i<callbacks.length();i++){
            JSONObject r=callbacks.getJSONObject(i);
            device.at=Math.max(device.at,r.getLong("alarm"));
            engine.receive(r.getString("key"),r.getLong("revision"),r.getLong("alarm"));
            if (engine.receive(r.getString("key"),r.getLong("revision"),r.getLong("alarm")))
                throw new AssertionError("Replay accepted");
        }
        for (StayAlarmEngine.Record r:journal.all()) states.put(r.event,r.state);
        System.out.println(new JSONObject().put("restoredDeadline",restoredDeadline).put("states",states).put("replacements",replacements).put("attempts",attempts));
    }
}
