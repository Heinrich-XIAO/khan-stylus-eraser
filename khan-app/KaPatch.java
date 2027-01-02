package app.kapatch;

import android.annotation.SuppressLint;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.Map;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** The extension on the Khan Academy app's exercise pages. patch.py calls load() and finished() from the app's web view. */
public final class KaPatch {
    // How the app names itself to MathTex's server, which answers only callers it knows.
    private static final String ORIGIN = "https://khan-app.mathtex.vercel.app";
    private static final int TIMEOUT_MS = 25000;
    // Each call of KaNative shows it: any frame of a page could call.
    private static final String TOKEN = UUID.randomUUID().toString();

    private KaPatch() {}

    /** In place of webView.loadUrl(): with Khan Academy's web scratchpad, not the app's own, and the way back to Java. */
    @SuppressLint({"JavascriptInterface", "AddJavascriptInterface"})
    public static void load(WebView view, String url, Map<String, String> headers) {
        if (isKhan(url)) {
            view.addJavascriptInterface(new Bridge(view), "KaNative");
            url = url.replace("&nativeDoodlepad=1", "");
            Dark.page(view, url.contains("&darkMode=1"));
            url = url.replace("&darkMode=1", ""); // Khan Academy's filter, which would undo ours
        }
        if (headers == null) view.loadUrl(url); else view.loadUrl(url, headers);
    }
    public static void load(WebView view, String url) { load(view, url, null); }

    /** After webViewClient.onPageFinished(). The script does nothing the second time on a page. */
    public static void finished(WebView view, String url) { finished(view, url, "ka/screen.js"); }
    static void finished(WebView view, String url, String asset) {
        if (!isKhan(url)) return;
        Dark.pictures(view);
        run(view, asset);
    }

    static boolean isKhan(String url) {
        try {
            URI uri = URI.create(url);
            return "https".equals(uri.getScheme()) && "www.khanacademy.org".equals(uri.getHost());
        } catch (RuntimeException e) { return false; }
    }

    private static void run(WebView view, String asset) {
        try (InputStream in = view.getContext().getAssets().open(asset)) {
            view.evaluateJavascript(script(read(in)), null);
        } catch (IOException e) { android.util.Log.w("KaPatch", asset, e); }
    }

    /** One of bundle.py's scripts, which knows the token. */
    static String script(String text) { return "(KA_TOKEN => {" + text + "\n})(" + JSONObject.quote(TOKEN) + ");"; }

    static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[65536];
        for (int n; (n = in.read(part)) > 0;) out.write(part, 0, n);
        return out.toString("UTF-8");
    }

    /** window.KaNative, for shim.js. A call with an id is answered by window.kaNativeReply(id, error, text). */
    static class Bridge {
        private final WebView view;
        Bridge(WebView view) { this.view = view; }

        static boolean ours(String token) { return TOKEN.equals(token); }

        /** MathJax. */
        @JavascriptInterface
        public void script(String token, int id, String file) {
            if (!ours(token) || !file.equals("mathjax/tex-svg.js")) return;
            view.post(() -> {
                try (InputStream in = view.getContext().getAssets().open("ka/ext/" + file)) { view.evaluateJavascript(read(in), null); reply(id, null, ""); }
                catch (IOException e) { reply(id, String.valueOf(e.getMessage()), null); }
            });
        }

        /** The extension's page, or Khan Academy's, in a screen of its own: Back returns here. */
        @JavascriptInterface
        public void open(String token, String url) {
            if (ours(token) && isKhan(url)) view.post(() -> view.getContext().startActivity(SiteActivity.at(view.getContext(), url)));
        }

        /** The feed's next problem. */
        @JavascriptInterface
        public void exercise(String token, String path) { if (ours(token)) view.post(() -> SiteActivity.exercise(view.getContext(), path)); }

        /** A swipe from the screen's side within these CSS pixels of its bottom is the page's (bluebook.js), not Android's Back. */
        @JavascriptInterface
        public void keepEdges(String token, int px) {
            if (!ours(token) || android.os.Build.VERSION.SDK_INT < 29) return;
            view.post(() -> view.setSystemGestureExclusionRects(java.util.Collections.singletonList(new android.graphics.Rect(0, view.getHeight() - Math.round(px * view.getResources().getDisplayMetrics().density), view.getWidth(), view.getHeight()))));
        }

        /** Whether a computer is connected. */
        @JavascriptInterface
        public void synced(String token, boolean yes) { if (ours(token)) SyncPrompt.synced(view.getContext(), yes); }

        /** What sync.js encrypts with: not in the page's storage, which is the website's too. */
        @JavascriptInterface
        public String secret(String token) { return ours(token) ? SyncPrompt.kept(view.getContext()).getString("secret", "") : ""; }
        @JavascriptInterface
        public void keepSecret(String token, String secret) { if (ours(token)) SyncPrompt.kept(view.getContext()).edit().putString("secret", secret).commit(); }

        /** The same addresses as in the manifest's host_permissions. body: in base64. The answer: { status, type, text }. */
        @JavascriptInterface
        public void http(String token, int id, String method, String url, String type, String body) {
            if (!ours(token)) return;
            new Thread(() -> {
                try { reply(id, null, send(method, url, type, body)); }
                catch (IOException | JSONException | RuntimeException e) { reply(id, String.valueOf(e.getMessage()), null); }
            }).start();
        }

        private static String send(String method, String url, String type, String body) throws IOException, JSONException {
            boolean mathtex = url.startsWith("https://mathtex.vercel.app/api/");
            if (!mathtex && !url.startsWith("https://docs.google.com/spreadsheets/") && !url.startsWith("https://script.google.com/macros/")) throw new IOException("Not an address this app may use");
            HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection();
            try {
                http.setConnectTimeout(TIMEOUT_MS);
                http.setReadTimeout(TIMEOUT_MS);
                http.setUseCaches(false);
                http.setRequestMethod(method);
                if (mathtex) http.setRequestProperty("Origin", ORIGIN);
                if (!body.isEmpty()) {
                    http.setDoOutput(true);
                    http.setRequestProperty("Content-Type", type);
                    try (OutputStream out = http.getOutputStream()) { out.write(android.util.Base64.decode(body, android.util.Base64.DEFAULT)); }
                }
                int status = http.getResponseCode();
                InputStream in = status < 400 ? http.getInputStream() : http.getErrorStream();
                return new JSONObject().put("status", status).put("type", http.getContentType() == null ? "" : http.getContentType()).put("text", in == null ? "" : read(in)).toString();
            } finally { http.disconnect(); }
        }

        private void reply(int id, String error, String text) {
            String js = "window.kaNativeReply?.(" + id + "," + (error == null ? "null" : JSONObject.quote(error)) + "," + (text == null ? "null" : JSONObject.quote(text)) + ")";
            view.post(() -> view.evaluateJavascript(js, null));
        }
    }
}
