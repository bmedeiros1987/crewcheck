package com.crewcheck.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import org.json.JSONObject;

import java.io.OutputStream;
import java.util.Locale;

/** Saves files exported by the web app to the phone's public Downloads folder. */
final class CrewCheckDownloads {
    private static final int MAX_BYTES = 35 * 1024 * 1024;
    private static final String FAILED = "{\"ok\":false}";

    private CrewCheckDownloads() {}

    /** Android 10+ needs no permission. On older versions the page falls back to the browser. */
    static String save(Context context, String fileName, String mimeType, String base64) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || base64 == null) return FAILED;
        String mime = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if (!mime.matches("[a-z0-9.+-]+/[a-z0-9.+-]+") || mime.contains("android.package-archive")) return FAILED;
        String name = fileName == null ? "" : fileName.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (name.isEmpty() || name.toLowerCase(Locale.ROOT).endsWith(".apk")) return FAILED;

        ContentResolver resolver = context.getContentResolver();
        Uri uri = null;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (bytes.length == 0 || bytes.length > MAX_BYTES) return FAILED;
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) return FAILED;
            try (OutputStream output = resolver.openOutputStream(uri)) {
                if (output == null) throw new IllegalStateException("no output");
                output.write(bytes);
            }
            ContentValues ready = new ContentValues();
            ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, ready, null, null);
            return new JSONObject().put("ok", true).put("uri", uri.toString()).toString();
        } catch (Exception error) {
            if (uri != null) try { resolver.delete(uri, null, null); } catch (Exception ignored) {}
            return FAILED;
        }
    }

    static void open(Context context, String value) {
        Uri uri = Uri.parse(value == null ? "" : value);
        if (!"content".equals(uri.getScheme()) || !MediaStore.AUTHORITY.equals(uri.getAuthority())) return;
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, context.getContentResolver().getType(uri));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        context.startActivity(Intent.createChooser(intent, "Abrir arquivo"));
    }
}
