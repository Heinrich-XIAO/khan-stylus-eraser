package app.kapatch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.InsetDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the extension has to show in the app: the question history, the feed's settings and courses, and syncing. Its pages
 * are never seen. They say what to show (screens.js, courses.js), and Screen or Question draws it. The problem feed starts
 * here too, and goes on to the app's own exercise screen.
 */
public final class SiteActivity extends Activity {
    /** The pages, on Khan Academy's address so that they share its storage. They come from this app, not from there. */
    private static final String PAGES = "/ka-stylus/", HERE = "https://www.khanacademy.org" + PAGES;
    static final String HISTORY = HERE + "screens.html?at=history", SYNC = HERE + "screens.html?at=sync";
    private static final String COURSES = HERE + "courses.html";
    static final String FEED = COURSES + "?open";
    private WebView web;
    private TextView title, other; // the bar: what's open, and the way to another screen
    private View cover; // a wheel over everything, until there's something to show
    private FrameLayout below;
    private View screen; // a Screen or a Question, over the web view
    private String key = ""; // which one it is
    private final Map<String, Integer> scrolled = new HashMap<>(); // where each was left
    private Camera camera; // waits to be allowed
    private boolean picking; // site.js is reading a course's skills, off Khan Academy's website

    static Intent at(Context from, String url) { return new Intent(from, SiteActivity.class).setData(Uri.parse(url)); }

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(Dark.bar(getWindow()) ? Dark.SURFACE : Color.WHITE); // seen behind Android's navigation bar
        LinearLayout bar = bar();
        page.addView(bar);
        if (Dark.isOn()) {
            View line = new View(this);
            line.setBackgroundColor(Dark.LINE);
            page.addView(line, new LinearLayout.LayoutParams(-1, Ui.dp(this, 1)));
        }
        below = new FrameLayout(this);
        int paper = Dark.isOn() ? Color.BLACK : Color.WHITE;
        below.setBackgroundColor(paper);
        web = new WebView(this);
        Dark.page(web, Dark.isOn());
        below.addView(web, new FrameLayout.LayoutParams(-1, -1));
        cover = new FrameLayout(this);
        cover.setBackgroundColor(Dark.isOn() ? Dark.SURFACE : Color.WHITE);
        cover.setClickable(true);
        ((FrameLayout) cover).addView(new Ui.Wheel(this), new FrameLayout.LayoutParams(Ui.dp(this, 96), Ui.dp(this, 96), Gravity.CENTER));
        below.addView(cover, new FrameLayout.LayoutParams(-1, -1));
        page.addView(below, new LinearLayout.LayoutParams(-1, 0, 1));
        page.setOnApplyWindowInsetsListener((v, in) -> {
            bar.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), 0);
            below.setPadding(in.getSystemWindowInsetLeft(), 0, in.getSystemWindowInsetRight(), 0);
            page.setPadding(0, 0, 0, in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(page);

        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(web), "KaNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && !KaPatch.isKhan(request.getUrl().toString()); // nothing here leads elsewhere
            }
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { finish(); return true; } // or Android ends the whole app
            @Override
            public void onPageStarted(WebView view, String url, Bitmap icon) {
                picking = url.endsWith("#ka-course") || (picking && isCourse(url)); // it can load again without the hash
                web.getSettings().setLoadsImagesAutomatically(!picking); // no one sees them
                show(null);
                cover.setVisibility(View.VISIBLE);
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (picking && request.isForMainFrame()) view.loadUrl(COURSES + "?slow=" + Uri.encode(request.getUrl().getPath()));
            }
            @Override
            public void onPageFinished(WebView view, String url) { if (isOwn(Uri.parse(url))) Dark.pictures(view); else KaPatch.finished(view, url, "ka/site.js"); }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return isOwn(request.getUrl()) ? own(request.getUrl(), request.isForMainFrame()) : null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) { return ask(message, null, result, true); }
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) { return ask(message, null, result, false); }
            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String was, JsPromptResult result) { return ask(message, was, result, true); }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(getIntent().getDataString());
    }

    private static boolean isOwn(Uri url) { return KaPatch.isKhan(url.toString()) && url.getPath().startsWith(PAGES); }

    /** A file of an extension's page. A page itself gets the scripts it needs in here, with their token, so nothing else may read it. */
    private WebResourceResponse own(Uri url, boolean wholePage) {
        String file = url.getPath().substring(PAGES.length()), kind = file.substring(file.lastIndexOf('.') + 1);
        boolean html = kind.equals("html");
        try {
            if (html && !wholePage) throw new IOException(file);
            InputStream in = getAssets().open("ka/ext/" + file);
            if (html) {
                String page = KaPatch.read(in), scripts = KaPatch.read(getAssets().open("ka/pages.js"));
                in = new ByteArrayInputStream(page.replace("<head>", "<head><script>" + KaPatch.script(scripts) + "</script>").getBytes("UTF-8"));
            }
            return new WebResourceResponse(html ? "text/html" : kind.equals("js") ? "text/javascript" : kind.equals("css") ? "text/css" : kind.equals("woff2") ? "font/woff2" : "image/png", "UTF-8", in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    /** One of the page's dialogs. was: what's in the field to type in, if it has one. */
    private boolean ask(String message, String was, JsResult result, boolean canCancel) {
        EditText field = was == null ? null : new EditText(this);
        AlertDialog.Builder box = new AlertDialog.Builder(this, Dark.isOn() ? android.R.style.Theme_Material_Dialog_Alert : 0).setMessage(message)
            .setPositiveButton(android.R.string.ok, (d, which) -> { if (field == null) result.confirm(); else ((JsPromptResult) result).confirm(field.getText().toString()); })
            .setOnCancelListener((d) -> result.cancel());
        if (canCancel) box.setNegativeButton(android.R.string.cancel, (d, which) -> result.cancel());
        if (field != null) {
            field.setText(was);
            field.setSingleLine();
            field.setSelectAllOnFocus(true);
            field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
            field.setContentDescription(message);
            field.setBackgroundTintList(ColorStateList.valueOf(Screen.blue()));
            FrameLayout around = new FrameLayout(this);
            around.setPadding(Ui.dp(this, 20), Ui.dp(this, 8), Ui.dp(this, 20), 0);
            around.addView(field);
            box.setView(around);
        }
        AlertDialog shown = box.show();
        if (Dark.isOn()) shown.getWindow().setBackgroundDrawable(new InsetDrawable(Ui.paper(this), Ui.dp(this, 16)));
        for (int button : new int[] {AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE}) shown.getButton(button).setTextColor(Screen.blue());
        return true;
    }

    /** On the app's own screen for it; without a path, its home page. */
    static void exercise(Context from, String path) {
        Uri to = Uri.parse(path.isEmpty() ? "khanacademy://home" : "https://www.khanacademy.org" + path);
        from.startActivity(new Intent(Intent.ACTION_VIEW, to).setClassName(from, FeedRow.MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private void act(int id, String value) { web.evaluateJavascript("kaDo(" + id + "," + (value.isEmpty() ? "undefined" : value) + ")", null); }

    /** What the page says to show; null while it's another page's turn. */
    private void show(JSONObject said) {
        View next = null;
        String now = said == null ? "" : said.optString("key");
        if (screen instanceof Screen) scrolled.put(key, screen.getScrollY());
        try {
            if (said != null) next = said.has("question") ? question(said.getJSONObject("question")) : list(said);
        } catch (JSONException e) { android.util.Log.w("KaPatch", "screen", e); return; }
        View was = screen;
        screen = next;
        if (was instanceof Question) ((Question) was).release(web);
        if (web.getParent() == null) below.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        if (next != null) below.addView(next, below.indexOfChild(cover), new FrameLayout.LayoutParams(-1, -1));
        if (was != null) below.removeView(was);
        key = now;
        setRequestedOrientation(camera == null ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        web.setImportantForAccessibility(next instanceof Question ? View.IMPORTANT_FOR_ACCESSIBILITY_YES : View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if (said == null) { other.setVisibility(View.GONE); return; }
        cover.setVisibility(View.GONE);
        title.setText(said.optString("title"));
        JSONObject to = said.optJSONObject("other");
        other.setVisibility(to == null ? View.GONE : View.VISIBLE);
        if (to != null) {
            other.setText(to.optString("text"));
            other.setOnClickListener((v) -> act(to.optInt("do"), ""));
        }
        Integer at = scrolled.get(now);
        if (at != null && next instanceof Screen) { View list = next; list.post(() -> list.scrollTo(0, at)); }
    }

    private View list(JSONObject said) throws JSONException {
        camera = null;
        return new Screen(this, said) {
            @Override void act(int id, String value) { SiteActivity.this.act(id, value); }
            @Override View camera() { return camera = scan(); }
        };
    }

    private View question(JSONObject said) throws JSONException {
        camera = null;
        if (screen instanceof Question) ((Question) screen).release(web); // from one question to another
        if (web.getParent() == null) below.addView(web, 0);
        return new Question(this, said, web) {
            private boolean busy;
            private double wanted = Double.NaN;
            @Override void act(int id) { SiteActivity.this.act(id, ""); }
            /** One at a time: while the page draws one moment, only the latest of the next ones is kept. */
            @Override
            void seek(double time) {
                wanted = time;
                if (busy) return;
                busy = true;
                wanted = Double.NaN;
                web.evaluateJavascript("kaSeek(" + (time < 0 ? "null" : String.valueOf(time)) + ")", (done) -> {
                    busy = false;
                    if (!Double.isNaN(wanted) && isAttachedToWindow()) seek(wanted);
                });
            }
        };
    }

    private boolean mayScan() { return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED; }
    private Camera scan() {
        Camera made = new Camera(this) {
            @Override void seen(String gray, int size) { web.evaluateJavascript("kaFrame('" + gray + "'," + size + ")", (done) -> look()); }
            @Override void failed() { web.evaluateJavascript("kaNoCamera(false)", null); }
        };
        if (mayScan()) made.post(made::start); else requestPermissions(new String[] {Manifest.permission.CAMERA}, 1);
        return made;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (results.length == 0 || camera == null) return;
        if (results[0] == PackageManager.PERMISSION_GRANTED) camera.start(); else web.evaluateJavascript("kaNoCamera(true)", null);
    }

    private final class Bridge extends KaPatch.Bridge {
        Bridge(WebView view) { super(view); }
        private OutputStream out; // of the file being saved
        private Uri saved;
        private boolean failed; // leaves out the parts still to come

        /** See screens.js. */
        @JavascriptInterface
        public void screen(String token, String said) {
            if (ours(token)) runOnUiThread(() -> { try { show(new JSONObject(said)); } catch (JSONException e) { android.util.Log.w("KaPatch", "screen", e); } });
        }
        /** The next screen takes a moment. */
        @JavascriptInterface
        public void wait(String token) { if (ours(token)) runOnUiThread(() -> cover.setVisibility(View.VISIBLE)); }
        @Override
        @JavascriptInterface
        public void exercise(String token, String path) { if (ours(token)) runOnUiThread(() -> { SiteActivity.exercise(SiteActivity.this, path); close(); }); }

        /** A file for Downloads, part after part, in base64. */
        @JavascriptInterface
        public void save(String token, String name, String part, boolean last) {
            if (!ours(token)) return;
            String said = null;
            try {
                if (out == null && !failed) {
                    ContentValues about = new ContentValues();
                    about.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    about.put(MediaStore.MediaColumns.MIME_TYPE, "application/x-tar");
                    saved = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
                    out = getContentResolver().openOutputStream(saved);
                }
                if (out == null) { if (last) failed = false; return; }
                out.write(Base64.decode(part, Base64.DEFAULT));
                if (last) { out.close(); out = null; said = "Saved to Downloads"; }
            } catch (IOException | RuntimeException e) {
                android.util.Log.w("KaPatch", name, e);
                try { if (out != null) out.close(); if (saved != null) getContentResolver().delete(saved, null, null); } catch (IOException | RuntimeException gone) { /* nothing to take away */ }
                out = null;
                saved = null;
                failed = !last;
                said = "Couldn’t save the file";
            }
            String text = said;
            if (text != null) runOnUiThread(() -> Toast.makeText(SiteActivity.this, text, Toast.LENGTH_SHORT).show());
        }
    }

    private LinearLayout bar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setBackgroundColor(Dark.of(Dark.NAVY)); // the app's own bar on a lesson
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int size = Ui.dp(this, 56);
        View back = new Ui.Back(this);
        back.setContentDescription("Back");
        back.setOnClickListener((v) -> onBackPressed());
        bar.addView(back, new LinearLayout.LayoutParams(size, size));
        title = Ui.text(this, "", 18, Color.WHITE, Typeface.BOLD);
        title.setAccessibilityHeading(true);
        title.setSingleLine();
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(0, -2, 1);
        at.leftMargin = -Ui.dp(this, 6); // as on the app's own exercises
        bar.addView(title, at);
        other = Ui.button(this, "", Color.WHITE, Color.TRANSPARENT);
        other.setVisibility(View.GONE);
        bar.addView(other, new LinearLayout.LayoutParams(-2, Ui.dp(this, 40)));
        String url = String.valueOf(getIntent().getDataString());
        title.setText(url.startsWith(COURSES) ? "Problem feed" : url.equals(SYNC) ? "Sync" : "Question history"); // until the page says
        return bar;
    }

    /** To the page's former screen, if it has one, or the former page. */
    @Override
    public void onBackPressed() {
        if (picking) { close(); return; }
        web.evaluateJavascript("window.kaBack ? kaBack() : false", (went) -> {
            if ("true".equals(went)) return;
            WebBackForwardList list = web.copyBackForwardList();
            int at = list.getCurrentIndex();
            if (at > 0 && isOwn(Uri.parse(list.getItemAtIndex(at - 1).getUrl()))) web.goBack(); else close();
        });
    }
    private static boolean isCourse(String url) { return Uri.parse(url).getPathSegments().size() == 2 && !isOwn(Uri.parse(url)); }

    /**
     * What to open again: pressing the app's icon takes away what's on top of its home page (MainActivity is singleTask).
     * Null once the learner has left by themselves.
     */
    static String left;
    private void close() { left = null; closed = true; finish(); }
    private boolean closed;

    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); web.saveState(state); }
    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
        if (camera != null) camera.end();
        String url = String.valueOf(web.getUrl());
        if (!closed) left = picking ? FEED : url;
    }
    @Override protected void onResume() { super.onResume(); web.onResume(); if (camera != null && mayScan()) camera.start(); }
    @Override protected void onDestroy() { ((FrameLayout) web.getParent()).removeView(web); web.destroy(); super.onDestroy(); }
}
