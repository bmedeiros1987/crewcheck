package com.crewcheck.app;

import android.webkit.JavascriptInterface;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The only object the WebView shows to every frame. Without the key, which exists only in the script
 * installed in the official page's main frame, it reaches nothing. */
public final class CrewCheckBridgeGate {
    static final String NAME="AndroidCrewCheckGate";
    private static final class Entry {final Object target;final Method method;Entry(Object target,Method method){this.target=target;this.method=method;}}
    private final String key=newKey();
    /** object name -> "method/argument count" -> implementation; replaced whole, read from the WebView's thread. */
    private volatile Map<String,Map<String,Entry>> objects=new LinkedHashMap<>();

    private static String newKey(){
        byte[] raw=new byte[32];new SecureRandom().nextBytes(raw);
        StringBuilder out=new StringBuilder();for(byte b:raw)out.append(String.format("%02x",b));return out.toString();
    }
    synchronized void register(Object target,String name){
        Map<String,Entry> methods=new LinkedHashMap<>();
        for(Method method:target.getClass().getMethods())if(method.isAnnotationPresent(JavascriptInterface.class)){
            method.setAccessible(true);methods.put(method.getName()+"/"+method.getParameterTypes().length,new Entry(target,method));
        }
        Map<String,Map<String,Entry>> next=new LinkedHashMap<>(objects);next.put(name,methods);objects=next;
    }
    synchronized void unregister(String name){
        Map<String,Map<String,Entry>> next=new LinkedHashMap<>(objects);next.remove(name);objects=next;
    }
    /** Synchronous, like the objects it replaces. A refusal or a failure is an exception in the page. */
    @JavascriptInterface public String call(String offered,String object,String method,String arguments) throws Exception {
        if(offered==null||!MessageDigest.isEqual(key.getBytes(StandardCharsets.UTF_8),offered.getBytes(StandardCharsets.UTF_8)))throw new SecurityException("refused");
        JSONArray given=new JSONArray(arguments);
        Map<String,Entry> methods=objects.get(object);
        Entry entry=methods==null?null:methods.get(method+"/"+given.length());
        if(entry==null)throw new NoSuchMethodException("Method not found");
        Class<?>[] types=entry.method.getParameterTypes();Object[] values=new Object[types.length];
        for(int i=0;i<types.length;i++)values[i]=convert(given.isNull(i)?null:given.get(i),types[i]);
        Object result;
        try{result=entry.method.invoke(entry.target,values);}
        catch(InvocationTargetException failure){throw new IllegalStateException("bridge method failed",failure.getCause());}
        return result==null?"":new JSONArray().put(result).toString(); // The platform also turns a null result into undefined.
    }
    private static Object convert(Object value,Class<?> type){
        if(type==String.class)return value==null?null:String.valueOf(value);
        if(type==boolean.class)return Boolean.TRUE.equals(value);
        Number number=value instanceof Number?(Number)value:0;
        if(type==int.class)return number.intValue();
        if(type==long.class)return number.longValue();
        if(type==double.class)return number.doubleValue();
        throw new IllegalArgumentException("unsupported parameter "+type);
    }
    /** Plain comparisons only: nothing here may depend on functions the page can replace. */
    static String onlyAt(List<String> origins){
        StringBuilder official=new StringBuilder("false");
        for(String origin:origins)official.append("||location.origin===").append(JSONObject.quote(origin));
        return official.toString();
    }
    /** Recreates the same window objects, with the key kept in a closure. */
    String script(List<String> origins) throws JSONException {
        JSONObject shape=new JSONObject();
        for(Map.Entry<String,Map<String,Entry>> object:objects.entrySet()){
            JSONArray names=new JSONArray();
            for(String signature:object.getValue().keySet())names.put(signature.substring(0,signature.indexOf('/')));
            shape.put(object.getKey(),names);
        }
        return "(function(){'use strict';"
            +"if(window!==window.top||!("+onlyAt(origins)+"))return;"
            +"var key="+JSONObject.quote(key)+",shape="+shape+";"
            +"function method(object,name){return function(){"
            +"var out=window."+NAME+".call(key,object,name,JSON.stringify(Array.prototype.slice.call(arguments)));"
            +"return out===''?undefined:JSON.parse(out)[0];};}"
            +"Object.keys(shape).forEach(function(object){if(window[object])return;var api={};"
            +"shape[object].forEach(function(name){api[name]=method(object,name);});window[object]=api;});"
            +"})();";
    }
}
