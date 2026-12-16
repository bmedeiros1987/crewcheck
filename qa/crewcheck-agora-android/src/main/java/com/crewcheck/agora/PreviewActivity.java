package com.crewcheck.agora;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

public final class PreviewActivity extends Activity {
    private WebView web;
    private static final String ORIGIN = "https://appassets.androidplatform.net/agora.html";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        showPreview();
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        showPreview();
    }

    private void showPreview() {
        disposePreview();
        int widgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        AgoraPreview.Context context = null;
        if (AgoraWidget.owns(this, AppWidgetManager.getInstance(this), widgetId)) {
            var p = AgoraWidget.prefs(this, widgetId);
            context = new AgoraPreview.Context(p.getInt("stage", 0), p.getBoolean("schedule", true),
                p.getBoolean("mobility", true), p.getBoolean("overnight", true), p.getBoolean("gate", true),
                p.getBoolean("weather", false), p.getBoolean("pickup", true));
        }
        final AgoraPreview.Context previewContext = context;
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (ORIGIN.equals(request.getUrl().toString())) {
                    try (var stream = getAssets().open("agora.html")) {
                        var buffer = new java.io.ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        for (int n; (n = stream.read(chunk)) != -1;) buffer.write(chunk, 0, n);
                        String html = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
                        byte[] page = AgoraPreview.bind(html, previewContext).getBytes(StandardCharsets.UTF_8);
                        return new WebResourceResponse("text/html", "UTF-8", new ByteArrayInputStream(page));
                    }
                    catch (java.io.IOException ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(web);
        web.loadUrl(ORIGIN);
    }

    @Override public void onPause() { if (web != null) web.onPause(); super.onPause(); }
    @Override public void onResume() { super.onResume(); if (web != null) web.onResume(); }
    private void disposePreview() {
        if (web != null) { setContentView(new android.widget.FrameLayout(this)); web.destroy(); web = null; }
    }
    @Override public void onDestroy() {
        disposePreview();
        super.onDestroy();
    }
}
