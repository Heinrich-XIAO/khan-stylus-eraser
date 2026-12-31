package app.kapatch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * The problem feed: Khan Academy's website, signed in as the app is, with the extension's feed on it. The app's own
 * exercise screen can't hold it, because it goes to no other page than its exercise.
 */
public final class FeedActivity extends Activity {
    private static final String START = "https://www.khanacademy.org/profile/me/courses#ka-open"; // feed-shim.js reads the hash
    private static final int NAVY = 0xff0b2149; // the app's own bar on a lesson
    private static final int COVER_MS = 20000;
    private WebView web;
    private View cover; // over the page while it's on its way to the first problem
    private PermissionRequest asking;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        LinearLayout bar = bar();
        page.addView(bar);
        FrameLayout below = new FrameLayout(this);
        below.setBackgroundColor(Color.WHITE);
        web = new WebView(this);
        below.addView(web, new FrameLayout.LayoutParams(-1, -1));
        cover = new FrameLayout(this);
        cover.setBackgroundColor(Color.WHITE);
        cover.setClickable(true);
        ProgressBar wheel = new ProgressBar(this);
        wheel.setIndeterminateTintList(ColorStateList.valueOf(Ui.BLUE));
        ((FrameLayout) cover).addView(wheel, new FrameLayout.LayoutParams(Ui.dp(this, 48), Ui.dp(this, 48), Gravity.CENTER));
        below.addView(cover, new FrameLayout.LayoutParams(-1, -1));
        cover.postDelayed(this::uncover, COVER_MS); // whatever happened
        page.addView(below, new LinearLayout.LayoutParams(-1, 0, 1));
        page.setOnApplyWindowInsetsListener((v, in) -> {
            bar.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), 0);
            below.setPadding(in.getSystemWindowInsetLeft(), 0, in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(page);

        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(web), "KaNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String host = String.valueOf(request.getUrl().getHost());
                if (host.equals("khanacademy.org") || host.endsWith(".khanacademy.org") || !request.isForMainFrame()) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); } catch (ActivityNotFoundException e) { /* nothing opens it */ }
                return true;
            }
            @Override
            public void onPageFinished(WebView view, String url) { KaPatch.finished(view, url, "ka/feed.js"); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) { runOnUiThread(() -> allow(request)); }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(START);
    }

    private void uncover() { cover.setVisibility(View.GONE); }

    private final class Bridge extends KaPatch.Bridge {
        Bridge(WebView view) { super(view); }
        /** The page is there to be seen. */
        @JavascriptInterface
        public void ready() { runOnUiThread(FeedActivity.this::uncover); }
    }

    private LinearLayout bar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setBackgroundColor(NAVY);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int size = Ui.dp(this, 56);
        View back = new Ui.Back(this);
        back.setContentDescription("Back");
        back.setOnClickListener((v) -> finish());
        bar.addView(back, new LinearLayout.LayoutParams(size, size));
        TextView title = Ui.text(this, "Problem feed", 18, Color.WHITE, Typeface.BOLD);
        title.setAccessibilityHeading(true);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-2, -2);
        at.leftMargin = -Ui.dp(this, 6); // as on the app's own exercises
        bar.addView(title, at);
        return bar;
    }

    /** The microphone, for Khan Academy's pages only. */
    private void allow(PermissionRequest request) {
        boolean mic = java.util.Arrays.equals(request.getResources(), new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        if (!mic || !KaPatch.isKhan(request.getOrigin().toString())) { request.deny(); return; }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { request.grant(request.getResources()); return; }
        if (asking != null) asking.deny();
        asking = request;
        requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 1);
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
        String url = String.valueOf(web.getUrl());
        if (web.canGoBack() && !url.contains("/e/") && !url.contains("/quiz/")) web.goBack(); else finish();
    }

    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); web.saveState(state); }
    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { ((FrameLayout) web.getParent()).removeView(web); web.destroy(); super.onDestroy(); }
}
