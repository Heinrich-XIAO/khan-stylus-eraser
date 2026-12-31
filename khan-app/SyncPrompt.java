package app.kapatch;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Asks once, on the home page, to add a computer to sync with. After that it's a row of the question history. */
final class SyncPrompt {
    private static final int INK = 0xff21242c;
    private static boolean showing;

    private SyncPrompt() {}

    static SharedPreferences kept(Context c) { return c.getApplicationContext().getSharedPreferences("ka-sync", Context.MODE_PRIVATE); }

    static void synced(Context c, boolean yes) { if (kept(c).getBoolean("synced", false) != yes) kept(c).edit().putBoolean("synced", yes).apply(); }

    static void show(Activity activity) {
        if (showing || activity.isFinishing() || !activity.hasWindowFocus() || kept(activity).getBoolean("asked", false) || kept(activity).getBoolean("synced", false)) return;
        showing = true;
        Dialog box = new Dialog(activity);
        LinearLayout in = new LinearLayout(activity);
        in.setOrientation(LinearLayout.VERTICAL);
        int gap = Ui.dp(activity, 24);
        in.setPadding(gap, gap, gap, gap);
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(Color.WHITE);
        paper.setCornerRadius(Ui.dp(activity, 4));
        in.setBackground(paper);
        TextView title = Ui.text(activity, "Add your computer", 24, INK, Typeface.BOLD);
        title.setAccessibilityHeading(true);
        in.addView(title);
        TextView about = Ui.text(activity, "Have the same question history and problem feed on your phone and your computer. Get a code on the computer, then scan it here.", 16, INK, Typeface.NORMAL);
        about.setLineSpacing(Ui.dp(activity, 4), 1);
        LinearLayout.LayoutParams under = new LinearLayout.LayoutParams(-1, -2);
        under.topMargin = Ui.dp(activity, 16);
        in.addView(about, under);
        LinearLayout buttons = new LinearLayout(activity);
        buttons.setGravity(Gravity.END);
        View later = Ui.button(activity, "Not now", Ui.BLUE, Color.TRANSPARENT), scan = Ui.primary(activity, "Scan code");
        later.setOnClickListener((v) -> box.dismiss());
        scan.setOnClickListener((v) -> { box.dismiss(); FeedRow.open(activity, SiteActivity.SYNC); });
        buttons.addView(later, new LinearLayout.LayoutParams(-2, Ui.dp(activity, 40)));
        buttons.addView(scan, new LinearLayout.LayoutParams(-2, Ui.dp(activity, 40)));
        LinearLayout.LayoutParams last = new LinearLayout.LayoutParams(-1, -2);
        last.topMargin = gap;
        in.addView(buttons, last);
        box.setContentView(in);
        box.setOnDismissListener((d) -> { showing = false; kept(activity).edit().putBoolean("asked", true).apply(); });
        box.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        box.show();
        box.getWindow().setLayout(Math.min(activity.getWindow().getDecorView().getWidth() - Ui.dp(activity, 32), Ui.dp(activity, 480)), -2);
    }
}
