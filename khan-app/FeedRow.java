package app.kapatch;

import android.app.Activity;
import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** The row at the bottom of the app's home page: the problem feed and the question history. A provider only because Android starts those with the app. */
public final class FeedRow extends ContentProvider implements Application.ActivityLifecycleCallbacks {
    static final String MAIN = "org.khanacademy.android.ui.library.MainActivity";
    private static final String HOME = "home-screen", ROW = "ka-feed-row";
    private static final int HEIGHT_DP = 57, LOOK_MS = 100, INK = 0xff21242c;

    @Override
    public boolean onCreate() {
        ((Application) getContext().getApplicationContext()).registerActivityLifecycleCallbacks(this);
        return true;
    }

    @Override
    public void onActivityCreated(Activity activity, Bundle state) {
        if (!activity.getClass().getName().equals(MAIN)) return;
        Dark.watch(activity);
        View all = activity.getWindow().getDecorView();
        View[] home = {null};
        boolean[] due = {false};
        Version version = new Version(activity);
        // React Native lays its views out without Android's layout events, so look after the page has drawn.
        all.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (due[0]) return true;
            due[0] = true;
            all.postDelayed(() -> {
                due[0] = false;
                version.show(all);
                if (home[0] == null || !home[0].isAttachedToWindow()) home[0] = find(all);
                if (home[0] != null && place(activity, (ViewGroup) home[0])) SyncPrompt.show(activity);
            }, LOOK_MS);
            return true;
        });
    }

    /** React Native keeps a view's testID as its tag. */
    private static View find(View view) {
        if (HOME.equals(view.getTag()) && view instanceof ViewGroup) return view;
        if (!(view instanceof ViewGroup)) return null;
        ViewGroup group = (ViewGroup) view;
        for (int i = 0; i < group.getChildCount(); i++) {
            View found = find(group.getChildAt(i));
            if (found != null) return found;
        }
        return null;
    }

    /** As the last child of the home page: React Native, which counts its own children, isn't put out, and the row comes and goes with the page. */
    private static boolean place(Activity activity, ViewGroup home) {
        Updates.Step step = Updates.step;
        int width = home.getWidth(), height = Ui.dp(home.getContext(), step == Updates.Step.NONE ? HEIGHT_DP : 2 * HEIGHT_DP);
        int light = lightTexts(home);
        if (width == 0 || light == 0) return false; // no text yet
        int ink = light > 0 ? Color.WHITE : INK;
        View row = home.findViewWithTag(ROW);
        if (row == null || ((Row) row).ink != ink || ((Row) row).step != step) {
            if (row != null) home.removeView(row);
            row = row(activity, ink, step);
            home.addView(row);
        }
        TextView progress = ((Row) row).progress;
        String now = "Downloading update: " + Updates.percent + "%";
        if (progress != null && !now.contentEquals(progress.getText())) progress.setText(now);
        if (row.getWidth() == width && row.getBottom() == home.getHeight()) return true;
        // React Native lays out only its own.
        row.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        row.layout(0, home.getHeight() - height, width, home.getHeight());
        ScrollView list = list(home);
        if (list != null && list.getPaddingBottom() != height) list.setPadding(0, 0, 0, height);
        return true;
    }

    /** React Native colors the text itself, not the view. */
    private static int colorOf(TextView view) {
        if (view.getText() instanceof Spanned) {
            ForegroundColorSpan[] spans = ((Spanned) view.getText()).getSpans(0, view.length(), ForegroundColorSpan.class);
            if (spans.length > 0) return spans[0].getForegroundColor();
        }
        return view.getCurrentTextColor();
    }

    private static ScrollView list(ViewGroup group) {
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (child instanceof ScrollView) return (ScrollView) child;
            ScrollView found = child instanceof ViewGroup ? list((ViewGroup) child) : null;
            if (found != null) return found;
        }
        return null;
    }

    /** Above zero on a dark page: how many more of its texts are light than dark. A few are the same on both. */
    private static int lightTexts(ViewGroup group) {
        int more = 0;
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (ROW.equals(child.getTag())) continue;
            if (child instanceof TextView) more += Color.luminance(colorOf((TextView) child)) > .5f ? 1 : -1;
            else if (child instanceof ViewGroup) more += lightTexts((ViewGroup) child);
        }
        return more;
    }

    private static final class Row extends LinearLayout {
        final int ink; // the page's text color, which tells light from dark
        final Updates.Step step;
        TextView progress;
        Row(Context c, int ink, Updates.Step step) { super(c); this.ink = ink; this.step = step; }
    }

    private static View row(Activity activity, int ink, Updates.Step step) {
        Context c = activity;
        boolean dark = ink == Color.WHITE;
        int blue = dark ? Dark.BLUE : Ui.BLUE;
        Row row = new Row(c, ink, step);
        row.setTag(ROW);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setBackgroundColor(dark ? Dark.SURFACE : Color.WHITE);
        row.setClickable(true); // or the lesson under it takes the tap
        if (step != Updates.Step.NONE) {
            TextView words = Ui.text(c, step == Updates.Step.INSTALLING ? "Installing update" : step == Updates.Step.FAILED ? "Couldn't update" : "Update available", 16, ink, Typeface.BOLD);
            if (step == Updates.Step.DOWNLOADING) row.progress = words;
            TextView update = Ui.button(c, step == Updates.Step.FAILED ? "Try again" : "Update", blue, Ui.BORDER);
            update.setOnClickListener((v) -> Updates.start(activity));
            if (step == Updates.Step.AVAILABLE || step == Updates.Step.FAILED) strip(row, dark, words, update);
            else {
                LinearLayout both = new LinearLayout(c);
                both.setOrientation(LinearLayout.VERTICAL);
                both.addView(words, new LinearLayout.LayoutParams(-1, -2)); // as wide as the row: its text changes without a new layout
                LinearLayout.LayoutParams under = new LinearLayout.LayoutParams(-1, -2);
                under.topMargin = Ui.dp(c, 4);
                // Android doesn't let an app that was replaced start again by itself.
                both.addView(Ui.text(c, "The app will close to update. Then open it again.", 14, dark ? 0xb8ffffff : 0xff5f6167, Typeface.NORMAL), under);
                strip(row, dark, both);
            }
        }
        TextView history = Ui.button(c, "History", blue, Color.TRANSPARENT), start = Ui.button(c, "Start", blue, Ui.BORDER);
        history.setContentDescription("Question history");
        start.setContentDescription("Start the problem feed");
        history.setOnClickListener((v) -> open(c, SiteActivity.HISTORY));
        start.setOnClickListener((v) -> open(c, SiteActivity.FEED));
        strip(row, dark, Ui.text(c, "Problem feed", 16, ink, Typeface.BOLD), history, start);
        return row;
    }

    private static void strip(LinearLayout row, boolean dark, View words, View... buttons) {
        Context c = row.getContext();
        View line = new View(c);
        line.setBackgroundColor(dark ? Dark.LINE : Ui.HAIRLINE);
        row.addView(line, new LinearLayout.LayoutParams(-1, Ui.dp(c, 1)));
        LinearLayout in = new LinearLayout(c);
        in.setGravity(Gravity.CENTER_VERTICAL);
        in.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), 0);
        in.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        for (View button : buttons) in.addView(button, new LinearLayout.LayoutParams(-2, Ui.dp(c, 40)));
        row.addView(in, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    /** Once, even if it's pressed twice. */
    static void open(Context c, String url) { c.startActivity(SiteActivity.at(c, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)); }

    @Override public void onActivityStarted(Activity a) {}
    @Override
    public void onActivityResumed(Activity activity) {
        if (!activity.getClass().getName().equals(MAIN)) return;
        Updates.check(activity);
        if (SiteActivity.left == null) return;
        String url = SiteActivity.left;
        SiteActivity.left = null;
        open(activity, url);
    }
    @Override public void onActivityPaused(Activity a) {}
    @Override public void onActivityStopped(Activity a) {}
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
    @Override public void onActivityDestroyed(Activity a) {}
    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri u) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
