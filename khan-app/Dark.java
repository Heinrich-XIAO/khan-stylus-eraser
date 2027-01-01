package app.kapatch;

import android.app.Activity;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import java.lang.ref.WeakReference;
import java.util.HashMap;
import java.util.Map;
import java.util.WeakHashMap;

/** The app's dark mode, near black instead of navy, down to Android's own bars. patch.py calls shade(), header() and statusBar() from the app. */
public final class Dark {
    static final int NAVY = 0xff0b2149, SURFACE = 0xff0b0d12, LINE = 0x29f7f8fa, BLUE = 0xff4682f3;
    private static final int NAVY_GAP = 0xff091b3d, GAP = 0xff000000; // between the surfaces; the app has it in dark mode only
    private static final int LIGHT_GAP = 0xfff7f8fa; // what the same views get in light mode

    private static boolean on;
    private static final Map<View, Integer> navy = new WeakHashMap<>(), headers = new WeakHashMap<>(); // the views the app made navy, and its color for them
    private static WeakReference<Activity> main = new WeakReference<>(null);
    private static Drawable light; // main's background in light mode, and its navigation bar
    private static int lightBar, lightButtons;

    private Dark() {}

    /** The app has no Java side to its setting, so the colors it asks for tell. In light mode a lesson's bar is navy too, and stays so. */
    public static Integer shade(View view, Integer color) {
        Integer was = navy.remove(view);
        if (color == null) return null;
        if (color == NAVY_GAP || color == NAVY) navy.put(view, color);
        if (color == NAVY_GAP) turn(true);
        else if (color == LIGHT_GAP && was != null && was == NAVY_GAP) turn(false);
        return of(color);
    }

    /** In place of setBackgroundColor() on the bar at the top, which isn't React Native's own. */
    public static void header(View bar, int color) {
        if (color == NAVY) headers.put(bar, color); else headers.remove(bar);
        bar.setBackgroundColor(of(color));
    }

    /** In place of window.setStatusBarColor(). */
    public static void statusBar(Window window, int color) { window.setStatusBarColor(of(color)); }

    /** NAVY, or what stands for it in dark mode. */
    static int of(int color) { return !on ? color : color == NAVY ? SURFACE : color == NAVY_GAP ? GAP : color; }

    static boolean isOn() { return on; }

    // Khan Academy's own filter for dark web pages, "hue-rotate(180deg) invert(1) brightness(1.1)": white becomes black, and hues stay.
    private static final float[] INVERTED = {
        .6314f, -1.573f, -.1584f, 0, 280.5f,
        -.4686f, -.473f, -.1584f, 0, 280.5f,
        -.4686f, -1.573f, .9416f, 0, 280.5f,
        0, 0, 0, 1, 0};
    // Videos, their thumbnails with the time on them, and photos keep their colors: they get the filter twice. A thumbnail's light edges, unseen on white, go.
    private static final String THUMB = "img:is([src*=\"ytimg.com\"], [src*=\"/googleusercontent/\"])", THUMBED = "div:has(> " + THUMB + " + div)", WHOLE = ".perseus-video-widget, " + THUMBED;
    private static final String PICTURES = "if (!document.querySelector('[data-ka-dark]')) { const style = document.createElement('style'); style.dataset.kaDark = ''; style.textContent = '"
        + WHOLE + ", :is(video, iframe[src*=\"youtube\"], img[src*=\".jp\"], " + THUMB + "):not(:is(" + WHOLE + ") *) { filter: hue-rotate(180deg) invert(1); } "
        + THUMBED + " { background: #000 !important; } " + THUMBED + " > div { box-shadow: none !important; }'; document.documentElement.append(style); }";

    /** A web page, as it's drawn: dark from its first moment, where Khan Academy's own filter comes once the page has loaded. */
    static void page(WebView web, boolean dark) {
        Paint paint = new Paint();
        paint.setColorFilter(new ColorMatrixColorFilter(INVERTED));
        web.setLayerType(dark ? View.LAYER_TYPE_HARDWARE : View.LAYER_TYPE_NONE, dark ? paint : null);
    }

    /** Once the page has loaded. */
    static void pictures(WebView web) { if (web.getLayerType() == View.LAYER_TYPE_HARDWARE) web.evaluateJavascript(PICTURES, null); }

    static void watch(Activity activity) {
        main = new WeakReference<>(activity);
        Window window = activity.getWindow();
        light = window.getDecorView().getBackground();
        lightBar = window.getNavigationBarColor();
        lightButtons = window.getDecorView().getSystemUiVisibility() & View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        if (on) paint(window);
    }

    private static void turn(boolean dark) {
        if (on == dark) return;
        on = dark;
        for (Map.Entry<View, Integer> each : new HashMap<>(navy).entrySet()) again(each.getKey(), each.getValue());
        for (View bar : headers.keySet()) bar.setBackgroundColor(of(NAVY));
        if (main.get() != null) paint(main.get().getWindow());
    }

    /** As the app itself sets a background: a plain setBackgroundColor() would take the view's borders away. */
    private static void again(View view, Integer color) {
        try {
            Class.forName("com.facebook.react.uimanager.a").getMethod("n", View.class, Integer.class).invoke(null, view, color);
        } catch (ReflectiveOperationException e) { android.util.Log.w("KaPatch", "dark", e); }
    }

    /** The app ends above Android's navigation bar, and the window shows behind that. */
    private static void paint(Window window) {
        window.setBackgroundDrawable(on ? new ColorDrawable(SURFACE) : light);
        window.setStatusBarColor(of(window.getStatusBarColor()));
        if (bar(window)) return;
        window.setNavigationBarColor(lightBar);
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(true);
        window.getDecorView().setSystemUiVisibility(window.getDecorView().getSystemUiVisibility() | lightButtons);
    }

    /** Android's navigation bar, in dark mode only: false in light mode. */
    static boolean bar(Window window) {
        if (!on) return false;
        window.setNavigationBarColor(SURFACE);
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(false); // or Android lays a light veil on it
        View all = window.getDecorView();
        all.setSystemUiVisibility(all.getSystemUiVisibility() & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        return true;
    }
}
