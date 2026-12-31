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
import org.json.JSONObject;

/** Finger and voice input on the Khan Academy app's exercise pages. patch.py calls load() and finished() from the app's web view. */
public final class KaPatch {
    private static final String MATHTEX = "https://mathtex.vercel.app/api/";
    // How the app names itself to MathTex's server, which answers only callers it knows.
    private static final String ORIGIN = "https://khan-app.mathtex.vercel.app";
    private static final int TIMEOUT_MS = 25000;

    private KaPatch() {}

    /** In place of webView.loadUrl(): with Khan Academy's web scratchpad, not the app's own, and the way back to Java. */
    @SuppressLint({"JavascriptInterface", "AddJavascriptInterface"})
    public static void load(WebView view, String url, Map<String, String> headers) {
        if (isKhan(url)) {
            view.addJavascriptInterface(new Bridge(view), "KaNative");
            url = url.replace("&nativeDoodlepad=1", "");
        }
        if (headers == null) view.loadUrl(url); else view.loadUrl(url, headers);
    }
    public static void load(WebView view, String url) { load(view, url, null); }

    /** After webViewClient.onPageFinished(). The script does nothing the second time on a page. */
    public static void finished(WebView view, String url) { finished(view, url, "ka/page.js"); }
    static void finished(WebView view, String url, String asset) {
        if (isKhan(url)) run(view, asset);
    }

    static boolean isKhan(String url) {
        try {
            URI uri = URI.create(url);
            return "https".equals(uri.getScheme()) && "www.khanacademy.org".equals(uri.getHost());
        } catch (RuntimeException e) { return false; }
    }

    private static void run(WebView view, String asset) {
        try (InputStream in = view.getContext().getAssets().open(asset)) {
            view.evaluateJavascript(read(in), null);
        } catch (IOException e) { android.util.Log.w("KaPatch", asset, e); }
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[65536];
        for (int n; (n = in.read(part)) > 0;) out.write(part, 0, n);
        return out.toString("UTF-8");
    }

    /** window.KaNative. Each call is answered by window.kaNativeReply(id, error, text). */
    static class Bridge {
        private final WebView view;
        Bridge(WebView view) { this.view = view; }

        @JavascriptInterface
        public void typesetter(int id) {
            view.post(() -> { run(view, "ka/tex-svg.js"); reply(id, null, ""); });
        }

        /** path: "transcribe" or "dictate". audio: a WAV file in base64, or empty. */
        @JavascriptInterface
        public void mathtex(int id, String path, String audio, String meta) {
            if (!path.equals("transcribe") && !path.equals("dictate")) return;
            new Thread(() -> {
                try { reply(id, null, post(path, audio, meta)); }
                catch (IOException | RuntimeException e) { reply(id, String.valueOf(e.getMessage()), null); }
            }).start();
        }

        private static String post(String path, String audio, String meta) throws IOException {
            String edge = "ka" + UUID.randomUUID();
            HttpURLConnection http = (HttpURLConnection) new URL(MATHTEX + path).openConnection();
            try {
                http.setConnectTimeout(TIMEOUT_MS);
                http.setReadTimeout(TIMEOUT_MS);
                http.setDoOutput(true);
                http.setRequestProperty("Origin", ORIGIN);
                http.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + edge);
                try (OutputStream out = http.getOutputStream()) {
                    if (!audio.isEmpty()) {
                        out.write(("--" + edge + "\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"take.wav\"\r\nContent-Type: audio/wav\r\n\r\n").getBytes("UTF-8"));
                        out.write(android.util.Base64.decode(audio, android.util.Base64.DEFAULT));
                        out.write("\r\n".getBytes("UTF-8"));
                    }
                    out.write(("--" + edge + "\r\nContent-Disposition: form-data; name=\"meta\"\r\n\r\n" + meta + "\r\n--" + edge + "--\r\n").getBytes("UTF-8"));
                }
                int status = http.getResponseCode();
                if (status != 200) throw new IOException("HTTP " + status);
                return read(http.getInputStream());
            } finally { http.disconnect(); }
        }

        private void reply(int id, String error, String text) {
            String js = "window.kaNativeReply?.(" + id + "," + (error == null ? "null" : JSONObject.quote(error)) + "," + (text == null ? "null" : JSONObject.quote(text)) + ")";
            view.post(() -> view.evaluateJavascript(js, null));
        }
    }
}
