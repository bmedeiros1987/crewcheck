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
    /** Synchronous, like the objects it replaces. A refusal or a failure is an exception in the page.
     * Values travel as they are, without an envelope, because an exported file can have tens of megabytes;
     * kinds has one letter for each: s text, b boolean, n number, z null. */
    @JavascriptInterface public String call(String offered,String object,String method,String kinds,String[] given) throws Exception {
        if(offered==null||!MessageDigest.isEqual(key.getBytes(StandardCharsets.UTF_8),offered.getBytes(StandardCharsets.UTF_8)))throw new SecurityException("refused");
        if(given==null||kinds==null||kinds.length()!=given.length)throw new IllegalArgumentException("arguments");
        Map<String,Entry> methods=objects.get(object);
        Entry entry=methods==null?null:methods.get(method+"/"+given.length);
        if(entry==null)throw new NoSuchMethodException("Method not found");
        Class<?>[] types=entry.method.getParameterTypes();Object[] values=new Object[types.length];
        for(int i=0;i<types.length;i++)values[i]=convert(kinds.charAt(i),given[i],types[i]);
        Object result;
        try{result=entry.method.invoke(entry.target,values);}
        catch(InvocationTargetException failure){throw new IllegalStateException("bridge method failed",failure.getCause());}
        return result==null?"":new JSONArray().put(result).toString(); // The platform also turns a null result into undefined.
    }
    private static Object convert(char kind,String value,Class<?> type){
        if(type==String.class)return kind=='z'?null:value;
        if(type==boolean.class)return kind=='b'&&"true".equals(value);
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
            +"var kinds='',values=[];for(var i=0;i<arguments.length;i++){var v=arguments[i],t=typeof v;"
            +"if(v===null||v===undefined){kinds+='z';values.push('');}"
            +"else{kinds+=t==='string'?'s':t==='boolean'?'b':t==='number'?'n':'s';values.push(t==='object'?JSON.stringify(v):String(v));}}"
            +"var out=window."+NAME+".call(key,object,name,kinds,values);"
            +"return out===''?undefined:JSON.parse(out)[0];};}"
            +"Object.keys(shape).forEach(function(object){if(window[object])return;var api={};"
            +"shape[object].forEach(function(name){api[name]=method(object,name);});window[object]=api;});"
            +"})();";
    }
}
