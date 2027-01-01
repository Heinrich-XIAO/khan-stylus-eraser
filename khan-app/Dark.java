package app.kapatch;

import android.app.Activity;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import java.lang.ref.WeakReference;
import java.util.HashMap;
import java.util.Map;
import java.util.WeakHashMap;

/** The app's dark mode, near black instead of navy, down to Android's own bars. patch.py calls shade(), header() and statusBar() from the app. */
public final class Dark {
    static final int NAVY = 0xff0b2149, SURFACE = 0xff0b0d12;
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
