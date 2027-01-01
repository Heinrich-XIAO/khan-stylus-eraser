package app.kapatch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.InsetDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The extension's own pages, and Khan Academy's website, signed in as the app is, for what the app has no screen for.
 * The problem feed starts here, with the list of courses or a wheel, and goes on to the app's own exercise screen.
 */
public final class SiteActivity extends Activity {
    /** The extension's pages, on Khan Academy's address so that they share its storage. They come from this app, not from there. */
    private static final String PAGES = "/ka-stylus/";
    static final String HISTORY = "https://www.khanacademy.org" + PAGES + "viewer.html";
    private static final String COURSES = "https://www.khanacademy.org" + PAGES + "courses.html";
    static final String FEED = COURSES + "?open"; // never seen: see courses.js
    private static final String SETTINGS = "https://www.khanacademy.org" + PAGES + "feed.html";
    static final String SYNC = "https://www.khanacademy.org" + PAGES + "sync.html";
    private static final int COVER_MS = 20000;
    private WebView web;
    private TextView title, other; // the bar: what's open, and the way to the other of the extension's two pages
    private View cover; // over the page while it's on its way to a problem
    private FrameLayout below;
    private Courses courses; // over all of them, to choose from
    private PermissionRequest asking;
    private boolean picking; // site.js is reading a course's skills
    private boolean inFeed; // the website, since the feed was started on it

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
        cover();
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
        web.getSettings().setMediaPlaybackRequiresUserGesture(false); // the camera's picture, on SYNC
        web.addJavascriptInterface(new Bridge(web), "KaNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String host = String.valueOf(request.getUrl().getHost()), at = request.getUrl().toString();
                // The extension's pages link to the website for what the app has itself.
                if (isOwn(Uri.parse(String.valueOf(view.getUrl()))) && KaPatch.isKhan(at)) {
                    if (at.endsWith("#ka-feed")) { view.loadUrl(FEED); return true; }
                    if (at.endsWith("/profile/me/courses")) { view.loadUrl(COURSES + "?add"); return true; }
                    if (isProblem(at)) { exercise(request.getUrl().getPath()); return true; }
                }
                if (host.equals("khanacademy.org") || host.endsWith(".khanacademy.org") || !request.isForMainFrame()) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); } catch (ActivityNotFoundException e) { /* nothing opens it */ }
                return true;
            }
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { finish(); return true; } // or Android ends the whole app
            @Override
            public void onPageStarted(WebView view, String url, Bitmap icon) {
                picking = url.endsWith("#ka-course") || (picking && isCourse(url)); // it can load again without the hash
                web.getSettings().setLoadsImagesAutomatically(!picking); // no one sees them
                if (courses != null) { below.removeView(courses); courses = null; }
                if (picking || url.startsWith(COURSES)) cover();
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (picking && request.isForMainFrame()) view.loadUrl(COURSES + "?slow=" + Uri.encode(request.getUrl().getPath()));
            }
            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean again) { name(url); }
            @Override
            public void onPageFinished(WebView view, String url) { if (isOwn(Uri.parse(url))) Dark.pictures(view); else KaPatch.finished(view, url, "ka/site.js"); }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return isOwn(request.getUrl()) ? own(request.getUrl(), request.isForMainFrame()) : null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) { runOnUiThread(() -> allow(request)); }
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) { return ask(message, result, true); }
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) { return ask(message, result, false); }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(getIntent().getDataString());
        web.requestFocus(); // the time on a question counts while the page has the focus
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
            return new WebResourceResponse(html ? "text/html" : kind.equals("js") ? "text/javascript" : kind.equals("woff2") ? "font/woff2" : "image/png", "UTF-8", in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    private boolean ask(String message, JsResult result, boolean canCancel) {
        AlertDialog.Builder box = new AlertDialog.Builder(this, Dark.isOn() ? android.R.style.Theme_Material_Dialog_Alert : 0).setMessage(message)
            .setPositiveButton(android.R.string.ok, (d, which) -> result.confirm()).setOnCancelListener((d) -> result.cancel());
        if (canCancel) box.setNegativeButton(android.R.string.cancel, (d, which) -> result.cancel());
        AlertDialog shown = box.show();
        if (Dark.isOn()) {
            shown.getWindow().setBackgroundDrawable(new InsetDrawable(Ui.paper(this), Ui.dp(this, 16)));
            for (int button : new int[] {AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE}) shown.getButton(button).setTextColor(Dark.BLUE);
        }
        return true;
    }

    private final Runnable uncover = this::uncover;
    private void cover() {
        cover.setVisibility(View.VISIBLE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        cover.removeCallbacks(uncover);
        cover.postDelayed(uncover, COVER_MS); // whatever happened
    }
    /** On the app's own screen for it; without a path, its home page. */
    static void exercise(Context from, String path) {
        Uri to = Uri.parse(path.isEmpty() ? "khanacademy://home" : "https://www.khanacademy.org" + path);
        from.startActivity(new Intent(Intent.ACTION_VIEW, to).setClassName(from, FeedRow.MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
    private void exercise(String path) { exercise(this, path); close(); }

    private void choose(JSONObject list) throws JSONException {
        if (courses != null) below.removeView(courses);
        courses = new Courses(this, list) {
            @Override void picked(String path, String name) { leave("kaPicked(" + JSONObject.quote(path) + "," + JSONObject.quote(name) + ")"); }
            @Override void pressed(String button) { leave("kaPressed(" + JSONObject.quote(button) + ")"); }
        };
        below.addView(courses, new FrameLayout.LayoutParams(-1, -1));
    }
    private void leave(String script) {
        below.removeView(courses);
        courses = null;
        cover();
        web.evaluateJavascript(script, null);
    }

    private void uncover() {
        String url = String.valueOf(web.getUrl());
        if (picking || url.startsWith(COURSES)) return; // never seen: each ends by itself
        cover.setVisibility(View.GONE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
    }

    private final class Bridge extends KaPatch.Bridge {
        Bridge(WebView view) { super(view); }
        private OutputStream out; // of the file being saved
        private Uri saved;
        private boolean failed; // leaves out the parts still to come

        /** The page is there to be seen. */
        @JavascriptInterface
        public void ready(String token) { if (ours(token)) runOnUiThread(SiteActivity.this::uncover); }

        /** courses.js has no problem to go on with. */
        @JavascriptInterface
        public void courses(String token, String list) {
            if (ours(token)) runOnUiThread(() -> { try { choose(new JSONObject(list)); } catch (JSONException e) { android.util.Log.w("KaPatch", "courses", e); } });
        }
        @Override
        @JavascriptInterface
        public void exercise(String token, String path) { if (ours(token)) runOnUiThread(() -> SiteActivity.this.exercise(path)); }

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
        back.setOnClickListener((v) -> { if (isOwn(Uri.parse(String.valueOf(web.getUrl())))) onBackPressed(); else close(); });
        bar.addView(back, new LinearLayout.LayoutParams(size, size));
        title = Ui.text(this, "", 18, Color.WHITE, Typeface.BOLD);
        title.setAccessibilityHeading(true);
        title.setSingleLine();
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(0, -2, 1);
        at.leftMargin = -Ui.dp(this, 6); // as on the app's own exercises
        bar.addView(title, at);
        other = Ui.button(this, "", Color.WHITE, Color.TRANSPARENT);
        other.setOnClickListener((v) -> web.loadUrl(isHistory(String.valueOf(web.getUrl())) ? SETTINGS : HISTORY));
        bar.addView(other, new LinearLayout.LayoutParams(-2, Ui.dp(this, 40)));
        name(getIntent().getDataString());
        return bar;
    }

    private static boolean isHistory(String url) { return url.startsWith(HISTORY); }

    private void name(String url) {
        boolean own = isOwn(Uri.parse(url));
        if (own) inFeed = false; else inFeed |= url.endsWith("#ka-course");
        title.setText(inFeed || url.startsWith(SETTINGS) || url.startsWith(COURSES) ? "Problem feed" : url.startsWith(SYNC) ? "Sync" : own ? "Question history" : "Khan Academy");
        other.setVisibility(own ? View.VISIBLE : View.GONE);
        other.setText(isHistory(url) ? "Problem feed" : "History");
    }

    /** The microphone, for Khan Academy's pages only, and the camera, for SYNC only. */
    private void allow(PermissionRequest request) {
        String wanted = request.getResources().length == 1 ? request.getResources()[0] : "";
        String needs = wanted.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE) ? Manifest.permission.RECORD_AUDIO
            : wanted.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && String.valueOf(web.getUrl()).startsWith(SYNC) ? Manifest.permission.CAMERA : null;
        if (needs == null || !KaPatch.isKhan(request.getOrigin().toString())) { request.deny(); return; }
        if (checkSelfPermission(needs) == PackageManager.PERMISSION_GRANTED) { request.grant(request.getResources()); return; }
        if (asking != null) asking.deny();
        asking = request;
        requestPermissions(new String[] {needs}, 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (asking == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) asking.grant(asking.getResources()); else asking.deny();
        asking = null;
    }

    /** Leaves from a problem, since the page before it is a problem that's done; elsewhere it's the browser's Back. */
    @Override
    public void onBackPressed() {
        WebBackForwardList list = web.copyBackForwardList();
        int at = list.getCurrentIndex();
        if (at < 1 || isProblem(list.getItemAtIndex(at).getUrl()) || (!isOwn(Uri.parse(list.getCurrentItem().getUrl())) && isProblem(list.getItemAtIndex(at - 1).getUrl()))) close(); else web.goBack();
    }
    private static boolean isCourse(String url) { return Uri.parse(url).getPathSegments().size() == 2 && !isOwn(Uri.parse(url)); }
    private static boolean isProblem(String url) { return url.matches(".*/(e|quiz|test)/.*"); }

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
        String url = String.valueOf(web.getUrl());
        if (!closed) left = inFeed ? FEED : url;
    }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { ((FrameLayout) web.getParent()).removeView(web); web.destroy(); super.onDestroy(); }
}
