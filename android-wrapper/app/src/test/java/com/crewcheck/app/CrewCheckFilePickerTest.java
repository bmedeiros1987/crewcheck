package com.crewcheck.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.Arrays;

/**
 * Standalone JVM test. Compile this file and CrewCheckFilePicker.java against the
 * same android-all 15 jar as regression-android-pdf-share-receive, then run main.
 * Intent, Uri, ClipData and picker code are real. UI and provider are controlled.
 */
public final class CrewCheckFilePickerTest {
    private static final String PAGE = "https://crewcheck.online/?app=1";
    private static final String[] IMAGES = {"image/png", "image/jpeg", "image/webp"};
    private static final Uri IMAGE = Uri.parse("content://media/external/images/media/77");
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final int OK = Activity.RESULT_OK;

    private static void check(boolean condition, String what) {
        if (!condition) throw new AssertionError(what);
    }

    private static final class Result implements ValueCallback<Uri[]> {
        int calls;
        Uri value;
        public void onReceiveValue(Uri[] values) {
            check(++calls == 1, "callback reused");
            check(values == null || values.length == 1, "multiple values delivered");
            value = values == null ? null : values[0];
        }
        void expected(Uri uri) {
            check(calls == 1 && java.util.Objects.equals(uri, value), "expected " + uri + " got " + value);
        }
    }

    private static final class Picker extends CrewCheckFilePicker {
        String current = PAGE;
        String type = IMAGES[0];
        byte[] bytes = {(byte)137,80,78,71,13,10,26,10};
        boolean click = true, connected = true, delay, failLaunch, denied;
        int launches, reads, retained, code;
        Runnable task;
        Intent intent;
        Picker() { super(null, null); }
        @Override String url() { return current; }
        @Override void evaluate(String script, ValueCallback<String> cb) {
            if (cb == null) return;
            cb.onReceiveValue(Boolean.toString(script.contains("(true)") ? click : connected));
        }
        @Override void start(Intent intent, String title, int code) {
            if (failLaunch) throw new IllegalStateException();
            this.intent = intent;
            this.code = code;
            launches++;
        }
        @Override void background(Runnable work) { if (delay) task = work; else work.run(); }
        @Override void onUi(Runnable work) { work.run(); }
        @Override String mime(Uri uri) { if (denied) throw new SecurityException(); return type; }
        @Override InputStream open(Uri uri) { reads++; return new ByteArrayInputStream(bytes); }
        @Override void retainPdf(Uri uri, int flags) { retained++; }
        Result request(String... accept) {
            Result result = new Result();
            check(show(result, accept, WebChromeClient.FileChooserParams.MODE_OPEN, false), "callback ownership");
            return result;
        }
        Result image(Intent result) {
            Result selected = request(IMAGES);
            check(receiveScreenshot(code, OK, result), "image request missing");
            check(retained == 0, "image permission persisted");
            return selected;
        }
    }

    private static Intent data(Uri uri) {
        return new Intent().setData(uri).addFlags(READ);
    }

    public static void main(String[] args) {
        byte[][] headers = {{(byte)137,80,78,71,13,10,26,10},{-1,-40,-1,-32},{82,73,70,70,4,0,0,0,87,69,66,80}};
        for (int i = 0; i < IMAGES.length; i++) {
            Picker p = new Picker();
            p.type = IMAGES[i];
            p.bytes = headers[i];
            p.image(data(IMAGE)).expected(IMAGE);
            check(p.reads == 1 && p.launches == 1 && p.code != CrewCheckFilePicker.PDF_REQUEST, "image path");
            check(Intent.ACTION_GET_CONTENT.equals(p.intent.getAction()) && p.intent.hasCategory(Intent.CATEGORY_OPENABLE), "openable content");
            check("image/*".equals(p.intent.getType()) && Arrays.equals(IMAGES, p.intent.getStringArrayExtra(Intent.EXTRA_MIME_TYPES)), "exact MIME allowlist");
            check(p.intent.getFlags() == READ && p.intent.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false)
                    && !p.intent.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), "temporary read, local, single");
        }
        Picker p = new Picker();
        for (String url : new String[]{null, "http://crewcheck.online", "https://www.crewcheck.online",
                "https://crewcheck.online:8443", "https://crewcheck.online@other.invalid", "https://user@crewcheck.online",
                "https://crewcheck.online.evil.test", "https://crewcheck.onrender.com", "file:///index.html", "about:blank"}) {
            p.current = url;
            p.request(IMAGES).expected(null);
        }
        p.current = PAGE;
        p.request("image/*").expected(null);
        p.request("image/png").expected(null);
        p.request("image/png,image/jpeg,image/webp,image/gif").expected(null);
        p.request("text/plain").expected(null);
        p.click = false;
        p.request(IMAGES).expected(null);
        p.click = true;
        Result multi = new Result(), capture = new Result();
        p.show(multi, IMAGES, WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE, false);
        p.show(capture, IMAGES, WebChromeClient.FileChooserParams.MODE_OPEN, true);
        multi.expected(null);
        capture.expected(null);
        check(p.launches == 0, "blocked picker opened");
        for (String url : new String[]{"file:///private.png", "https://example.org/test.jpg", "content:///missing", "content://media",
                "content://user@media/test", "content://media/item#fragment", "data:image/png;base64,iVBOR"}) {
            p.image(data(Uri.parse(url))).expected(null);
        }
        p.image(data(IMAGE).setFlags(0)).expected(null);
        p.image(new Intent().setDataAndType(IMAGE, "image/gif").addFlags(READ)).expected(null);
        p.image(null).expected(null);
        ClipData clip = ClipData.newRawUri("fixture", IMAGE);
        clip.addItem(new ClipData.Item(Uri.parse("content://media/second")));
        Intent many = data(IMAGE);
        many.setClipData(clip);
        p.image(many).expected(null);
        for (String type : new String[]{null,"image/gif","image/svg+xml","application/pdf","application/octet-stream"}) {
            p.type = type;
            p.image(data(IMAGE)).expected(null);
        }
        check(p.reads == 0, "rejected selection opened");
        p.type = "image/png";
        p.bytes = headers[1];
        p.image(data(IMAGE)).expected(null);
        p.denied = true;
        p.image(data(IMAGE)).expected(null);
        p = new Picker();
        p.failLaunch = true;
        p.request(IMAGES).expected(null);
        p.failLaunch = false;
        Result first = p.request("image/png,image/jpeg,image/webp");
        int firstCode = p.code;
        p.request(".pdf").expected(null);
        p.receivePdf(OK, data(IMAGE));
        check(first.calls == 0, "PDF completed screenshot");
        p.receiveScreenshot(firstCode, Activity.RESULT_CANCELED, data(IMAGE));
        first.expected(null);
        Result next = p.request(IMAGES);
        check(!p.receiveScreenshot(firstCode, OK, data(IMAGE)) && next.calls == 0, "late result crossed requests");
        p.current = "https://other.invalid/";
        p.receiveScreenshot(p.code, OK, data(IMAGE));
        next.expected(null);
        p = new Picker();
        p.connected = false;
        p.image(data(IMAGE)).expected(null);
        p.connected = true;
        p.delay = true;
        Result old = p.image(data(IMAGE));
        p.cancel();
        old.expected(null);
        Result newer = p.request(IMAGES);
        p.task.run();
        check(newer.calls == 0, "late header completed a new request");
        p.cancel();
        newer.expected(null);
        p = new Picker();
        Result pdf = p.request(".pdf", "application/pdf");
        check(p.code == CrewCheckFilePicker.PDF_REQUEST && Intent.ACTION_OPEN_DOCUMENT.equals(p.intent.getAction())
                && "application/pdf".equals(p.intent.getType()) && (p.intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0, "PDF chooser changed");
        p.request(IMAGES).expected(null);
        check(!p.receiveScreenshot(firstCode, OK, data(IMAGE)), "stale image handled as PDF");
        p.type = "application/pdf";
        Uri roster = Uri.parse("content://docs/roster.pdf");
        p.receivePdf(OK, data(roster));
        pdf.expected(roster);
        check(p.retained == 1, "PDF permission not retained");
        for (String[] accept : new String[][]{null, {}, {""}, {"*/*"}, {"application/pdf,.pdf"}}) {
            Result wallet = p.request(accept);
            check("application/pdf".equals(p.intent.getType()), "generic chooser must stay PDF-only");
            p.receivePdf(OK, data(roster));
            wallet.expected(roster);
        }
        Result generic = p.request("*/*");
        p.type = "image/png";
        p.receivePdf(OK, data(IMAGE));
        generic.expected(null);
        check(p.retained == 6, "fallback persisted non-PDF");
        System.out.println("PASS Android chooser: PNG/JPEG/WebP, origins, MIME, grants, URI, cancellation, stale results, PDF");
    }
}
