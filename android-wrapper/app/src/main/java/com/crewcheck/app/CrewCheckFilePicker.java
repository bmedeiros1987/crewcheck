package com.crewcheck.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Single, user-selected document for the main WebView. State changes run on the UI thread. */
class CrewCheckFilePicker {
    static final int PDF_REQUEST = 4242;
    private static final String[] IMAGES = {"image/png", "image/jpeg", "image/webp"};
    private static int nextImageRequest = 0x6000;
    private final Activity activity;
    private final WebView view;
    private ValueCallback<Uri[]> pending;
    private int waitingFor;
    private String page;

    // onShowFileChooser does not identify the requesting frame. Confirm a recent trusted
    // click on the stay editor's own input, never an iframe, synthetic event or focus.
    private static final String INSTALL = """
        (() => {
          if (window !== top || location.origin !== 'https://crewcheck.online' || window.__ccStayPicker) return;
          let input, clicked;
          document.addEventListener('click', event => {
            input = event.isTrusted && event.target.matches?.('.cc-stay-screenshot input[type=file]') ? event.target : null;
            clicked = performance.now();
          }, true);
          window.__ccStayPicker = claim => {
            if (!input?.isConnected || input.multiple || input.disabled || input.hasAttribute('capture')
                || input.accept !== 'image/png,image/jpeg,image/webp') return false;
            if (!claim) return clicked === null;
            if (clicked === null || performance.now() - clicked > 2500) return false;
            clicked = null;
            return true;
          };
        })()
        """;

    CrewCheckFilePicker(Activity activity, WebView view) {
        this.activity = activity;
        this.view = view;
    }

    static boolean trusted(String url) {
        try {
            URI uri = URI.create(url);
            return "https".equalsIgnoreCase(uri.getScheme())
                    && ("crewcheck.online".equalsIgnoreCase(uri.getRawAuthority())
                        || "crewcheck.online:443".equalsIgnoreCase(uri.getRawAuthority()));
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    void pageReady(String url) {
        if (trusted(url) && trusted(url())) evaluate(INSTALL, null);
    }

    boolean show(ValueCallback<Uri[]> callback, String[] accept, int mode, boolean capture) {
        if (callback == null) return false;
        Set<String> types = new HashSet<>();
        if (accept != null) for (String group : accept) {
            if (group == null) continue;
            for (String type : group.split(",", -1)) types.add(type.trim().toLowerCase(Locale.ROOT));
        }
        boolean image = types.equals(new HashSet<>(Arrays.asList(IMAGES)));
        // CreWallet has no accept attribute. Keep its legacy PDF-only chooser.
        boolean pdf = types.contains("application/pdf") || types.contains(".pdf") || types.isEmpty()
                || (types.size() == 1 && (types.contains("") || types.contains("*/*")));
        String current = url();
        if (pending != null || waitingFor != 0 || capture || mode != WebChromeClient.FileChooserParams.MODE_OPEN
                || (!pdf && !image) || current == null || (image && !trusted(current))) {
            callback.onReceiveValue(null);
            return true;
        }
        pending = callback;
        page = current;
        if (image) {
            verifyInput(callback, true, () -> {
                if (nextImageRequest > 0x7fff) nextImageRequest = 0x6000;
                launch(callback, nextImageRequest++);
            });
        } else {
            launch(callback, PDF_REQUEST);
        }
        return true;
    }

    private void verifyInput(ValueCallback<Uri[]> callback, boolean claim, Runnable action) {
        if (pending != callback) return;
        if (!page.equals(url()) || !trusted(page)) { cancel(); return; }
        try {
            evaluate("window.__ccStayPicker?.(" + claim + ") === true", result -> {
                if (pending != callback) return;
                if ("true".equals(result) && page.equals(url())) action.run();
                else cancel();
            });
        } catch (RuntimeException error) { cancel(); }
    }

    private void launch(ValueCallback<Uri[]> callback, int code) {
        boolean pdf = code == PDF_REQUEST;
        Intent intent = new Intent(pdf ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
        if (pdf) {
            intent.setType("application/pdf");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/pdf", "application/octet-stream"});
            intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        } else {
            intent.setType("image/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, IMAGES.clone());
            intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        }
        waitingFor = code;
        try {
            start(intent, pdf ? "Escolher PDF da escala" : "Escolher print de hotel ou transporte", code);
        } catch (RuntimeException unavailable) {
            waitingFor = 0;
            finish(callback, null);
        }
    }

    void receivePdf(int result, Intent data) {
        if (waitingFor != PDF_REQUEST) return;
        waitingFor = 0;
        if (pending == null) return;
        Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && page.equals(url())) {
            try {
                String type = mime(uri);
                if (type != null && !"application/pdf".equals(type) && !"application/octet-stream".equals(type)) uri = null;
            } catch (RuntimeException invalid) { uri = null; }
            if (uri != null) {
                try { retainPdf(uri, data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION); }
                catch (RuntimeException ignored) { /* Some PDF providers grant only temporary access. */ }
            }
        } else uri = null;
        finish(pending, uri);
    }

    boolean receiveScreenshot(int code, int result, Intent data) {
        if (code == 0 || code == PDF_REQUEST || code != waitingFor) return false;
        waitingFor = 0;
        ValueCallback<Uri[]> callback = pending;
        if (callback == null) return true;
        Uri uri = result == Activity.RESULT_OK && page.equals(url()) ? selectedImage(data) : null;
        if (uri == null) { cancel(); return true; }
        // Providers can be slow. Only inspect a bounded header here. The local OCR
        // decoder rechecks signature, dimensions and byte limits before preview.
        background(() -> {
            boolean valid = validImage(uri);
            onUi(() -> {
                if (pending != callback) return;
                if (valid) verifyInput(callback, false, () -> finish(callback, uri));
                else cancel();
            });
        });
        return true;
    }

    private static Uri selectedImage(Intent data) {
        if (data == null || (data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) return null;
        if (data.getType() != null && !Arrays.asList(IMAGES).contains(data.getType())) return null;
        Uri uri = data.getData();
        ClipData clip = data.getClipData();
        if (clip != null) {
            if (clip.getItemCount() != 1) return null;
            Uri item = clip.getItemAt(0).getUri();
            if (uri != null && !uri.equals(item)) return null;
            uri = item;
        }
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getEncodedAuthority() == null
                || !uri.getEncodedAuthority().matches("[A-Za-z0-9_.-]+") || uri.getPathSegments().isEmpty()
                || uri.getFragment() != null) return null;
        return uri;
    }

    private boolean validImage(Uri uri) {
        try {
            String type = mime(uri);
            if (!Arrays.asList(IMAGES).contains(type)) return false;
            try (DataInputStream stream = new DataInputStream(open(uri))) {
                int first = stream.readInt();
                if ("image/png".equals(type)) return first == 0x89504e47 && stream.readInt() == 0x0d0a1a0a;
                if ("image/jpeg".equals(type)) return first >>> 8 == 0xffd8ff;
                return first == 0x52494646 && stream.skipBytes(4) == 4 && stream.readInt() == 0x57454250;
            }
        } catch (IOException | RuntimeException error) { return false; }
    }

    void cancel() {
        // Drain an already launched PDF's fixed request code before allowing reuse.
        if (waitingFor != PDF_REQUEST) waitingFor = 0;
        if (pending != null) finish(pending, null);
    }

    private void finish(ValueCallback<Uri[]> callback, Uri uri) {
        pending = null;
        page = null;
        callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    String url() { return view.getUrl(); }
    void evaluate(String script, ValueCallback<String> result) { view.evaluateJavascript(script, result); }
    void start(Intent intent, String title, int code) { activity.startActivityForResult(Intent.createChooser(intent, title), code); }
    String mime(Uri uri) { return activity.getContentResolver().getType(uri); }
    InputStream open(Uri uri) throws IOException { return activity.getContentResolver().openInputStream(uri); }
    void retainPdf(Uri uri, int flags) { activity.getContentResolver().takePersistableUriPermission(uri, flags); }
    void background(Runnable work) { new Thread(work, "CrewCheck-image-header").start(); }
    void onUi(Runnable work) { activity.runOnUiThread(work); }
}
