package com.crewcheck.app;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/** Test-only stdin/stdout port. Real Java host decisions, bridge and engine.
 * The authenticated identity, journal, clock and Android device are synthetic. */
public final class StayAlarmEditorWireFixture {
    private final StayAlarmHostAdmissionFixture.LocalFixture f = new StayAlarmHostAdmissionFixture.LocalFixture();
    private final Map<String, StayAlarmEngine.Record> records = new LinkedHashMap<>();
    private final Map<String, StayAlarmEngine.Record> callbacks = new LinkedHashMap<>();
    private final StayAlarmAndroid disk;
    private final StayAlarmDurableAuthority durable;
    private final StayAlarmEngine.Store store = new StayAlarmEngine.Store() {
        public StayAlarmEngine.Record read(String key) throws Exception { return disk==null ? records.get(key) : disk.read(key); }
        public java.util.List<StayAlarmEngine.Record> all() throws Exception { return disk==null ? new ArrayList<>(records.values()) : disk.all(); }
        public void commit(StayAlarmEngine.Record record) throws Exception {
            if (disk == null) f.journal.commit(record); else disk.commit(record);
            records.put(record.key, record);
            if ("scheduled".equals(record.state)) callbacks.put(record.event, record);
        }
    };
    private boolean permitted = true;
    private final StayAlarmEngine.Device device = new StayAlarmEngine.Device() {
        public long now(){ return f.device.now(); }
        public boolean permitted(){ return permitted && f.device.permitted(); }
        public void replace(StayAlarmEngine.Record r) throws Exception { f.device.replace(r); }
        public void cancel(String key) throws Exception { f.device.cancel(key); }
        public void notify(StayAlarmEngine.Record r) throws Exception { f.device.notify(r); }
    };
    private final StayAlarmEngine engine;
    private final StayAlarmBridge bridge;
    private StayAlarmEditorWireFixture(String[] args) {
        StayAlarmDiskRecoveryFixture context=args.length==0 ? null : new StayAlarmDiskRecoveryFixture(args[0]);
        disk=context==null ? null : new StayAlarmAndroid(context);
        durable=context==null ? f.durable : StayAlarmDurableAuthorityAndroid.open(context);
        engine=new StayAlarmEngine(store,device,new StayAlarmCompositeOwner(f.session,durable));
        bridge=new StayAlarmBridge(engine,f.session);
    }

    private String exchange(JSONObject msg) throws Exception {
        String id = msg.getString("id");
        String state = "rejected", payload = null;
        switch (msg.getString("action")) {
            case "authenticate":
                String candidate = msg.getString("token");
                if (!candidate.equals("fixture-A") && !candidate.equals("fixture-B")) break;
                String account = candidate.substring("fixture-".length());
                long generation = f.session.begin();
                engine.recover(false);
                if (StayAlarmHostAndroid.acceptVerified(f.session, durable, generation, account, f.now + 300000)) {
                    engine.recover(false);
                    state = "verified";
                    payload = new JSONObject(bridge.capabilities()).put("leaseRemainingMillis", f.session.remaining()).toString();
                }
                break;
            case "capabilities":
                if (!f.session.current(f.session.generation())) break;
                payload = new JSONObject(bridge.capabilities()).put("leaseRemainingMillis", f.session.remaining()).toString();
                state = "ok";
                break;
            case "transact":
                if (f.session.activeOwner() == null) break;
                payload = StayAlarmHostAndroid.transactOrRevoke(bridge, f.session, durable, msg.getString("payload"));
                if (payload != null) state = "ok";
                break;
            case "suspend":
                f.session.revoke();
                engine.recover(false);
                state = "suspended";
                break;
            case "revoke":
                if (StayAlarmHostAndroid.revokeLocal(f.session, durable, msg.optString("ownerId", null), msg.optString("ownerEpoch", null))) state = "revoked";
                engine.recover(false);
                break;
            case "fixture":
                if (msg.has("permitted")) permitted = msg.getBoolean("permitted");
                if (msg.optBoolean("counters")) return new JSONObject()
                    .put("cancel", f.cancelled).put("replace", f.replaced).put("notify", f.displayed).toString();
                if (msg.has("diskFailure")) f.failJournal = msg.getBoolean("diskFailure");
                if (msg.has("due")) {
                    StayAlarmEngine.Record r = callbacks.get(msg.getString("due"));
                    if (r == null) throw new AssertionError("Never scheduled");
                    f.now = Math.max(f.now, r.alarm);
                    engine.receive(r.key, r.revision, r.alarm);
                }
                if (msg.optBoolean("callbacks",false)) {
                    org.json.JSONArray envelopes=new org.json.JSONArray();
                    for (StayAlarmEngine.Record r:callbacks.values()) envelopes.put(new JSONObject()
                        .put("key",r.key).put("revision",r.revision).put("alarm",r.alarm));
                    return new JSONObject().put("callbacks",envelopes).toString();
                }
                JSONObject states = new JSONObject();
                for (StayAlarmEngine.Record r : records.values()) states.put(r.key, r.state);
                return new JSONObject().put("states", states).put("attempts", f.displayed).toString();
            default: throw new AssertionError("Unexpected test command");
        }
        return StayAlarmHostAndroid.response(id, state, payload);
    }

    public static void main(String[] args) throws Exception {
        if (StayAlarmHostAndroid.PREPARED_HOST_ENABLED || StayAlarmHostAndroid.PREPARED_OVERNIGHT_LEASE_ENABLED)
            throw new AssertionError("QA must run with production gates OFF");
        StayAlarmEditorWireFixture port = new StayAlarmEditorWireFixture(args);
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = input.readLine()) != null) System.out.println(port.exchange(new JSONObject(line)));
    }
}
