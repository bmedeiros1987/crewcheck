package com.crewcheck.agora;

final class AgoraPreview {
    static final String MARKER = "/*__AGORA_NATIVE_QA__*/null";
    record Context(int stage, boolean schedule, boolean mobility, boolean overnight,
                   boolean gate, boolean weather, boolean pickup) {}

    // Only primitives from this isolated QA widget can enter the local preview.
    static String bind(String html, Context context) {
        if (context == null) return html;
        int stage = Math.max(0, Math.min(context.stage(), AgoraState.Stage.values().length - 1));
        String data = "{\"stage\":" + stage + ",\"schedule\":" + context.schedule()
            + ",\"leave\":" + context.mobility() + ",\"stay\":" + context.overnight()
            + ",\"gate\":" + context.gate() + ",\"weather\":" + context.weather()
            + ",\"pickup\":" + context.pickup() + "}";
        return html.replace(MARKER, data);
    }

    private AgoraPreview() {}
}
