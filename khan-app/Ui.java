package app.kapatch;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.widget.TextView;

/** Khan Academy's look, with the app's own fonts. */
final class Ui {
    static final int BLUE = 0xff1865f2, HAIRLINE = 0xffdbdcdd, BORDER = 0xff909296;

    private Ui() {}

    static int dp(Context c, float n) { return Math.round(n * c.getResources().getDisplayMetrics().density); }

    static TextView text(Context c, String words, int sp, int color, int style) {
        TextView view = new TextView(c);
        view.setText(words);
        view.setTextSize(sp);
        view.setTextColor(color);
        view.setIncludeFontPadding(false);
        view.setTypeface(Typeface.createFromAsset(c.getAssets(), style == Typeface.BOLD ? "fonts/Lato-Bold.ttf" : "fonts/Lato-Regular.ttf"));
        return view;
    }

    /** What a dialog is on. */
    static GradientDrawable paper(Context c) {
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(Dark.isOn() ? Dark.SURFACE : Color.WHITE);
        if (Dark.isOn()) paper.setStroke(dp(c, 1), Dark.LINE);
        paper.setCornerRadius(dp(c, 4));
        return paper;
    }

    /** A secondary button, 40dp high. */
    static TextView button(Context c, String words, int color, int border) {
        TextView view = text(c, words, 16, color, Typeface.BOLD);
        view.setGravity(Gravity.CENTER);
        view.setPadding(dp(c, 16), 0, dp(c, 16), 0);
        view.setMinimumHeight(dp(c, 40));
        GradientDrawable box = new GradientDrawable(), mask = new GradientDrawable();
        box.setCornerRadius(dp(c, 4)); box.setStroke(dp(c, 1), border);
        mask.setCornerRadius(dp(c, 4)); mask.setColor(-1);
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(color & 0x33ffffff), box, mask));
        view.setClickable(true);
        view.setFocusable(true);
        view.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override
            public void onInitializeAccessibilityNodeInfo(View v, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(v, info);
                info.setClassName("android.widget.Button");
            }
        });
        return view;
    }

    /** The one filled button of a view. */
    static TextView primary(Context c, String words) {
        int blue = Dark.isOn() ? Dark.BLUE : BLUE;
        TextView view = button(c, words, Color.WHITE, blue);
        GradientDrawable box = new GradientDrawable(), mask = new GradientDrawable();
        box.setCornerRadius(dp(c, 4)); box.setColor(blue);
        mask.setCornerRadius(dp(c, 4)); mask.setColor(-1);
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), box, mask));
        return view;
    }

    /** The app's own while an exercise loads, 96dp. */
    static final class Wheel extends View {
        private static final int TURN_MS = 1000;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Wheel(Context c) {
            super(c);
            paint.setColor(Dark.isOn() ? Color.WHITE : HAIRLINE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(c, 8));
            paint.setStrokeCap(Paint.Cap.ROUND);
        }
        @Override
        protected void onDraw(Canvas canvas) {
            float in = paint.getStrokeWidth() / 2, turned = SystemClock.uptimeMillis() % TURN_MS * 360f / TURN_MS;
            canvas.drawArc(in, in, getWidth() - in, getHeight() - in, turned, 280, false, paint);
            if (isShown()) postInvalidateOnAnimation();
        }
    }

    /** The app's arrow in the bar of a lesson. */
    static final class Back extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Back(Context c) {
            super(c);
            paint.setColor(Dark.isOn() ? Dark.BLUE : Color.WHITE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(c, 2));
        }
        @Override
        protected void onDraw(Canvas canvas) {
            float d = getResources().getDisplayMetrics().density, x = getWidth() / 2f, y = getHeight() / 2f;
            canvas.drawLine(x - 7 * d, y, x + 8 * d, y, paint);
            canvas.drawLine(x - 7.3f * d, y + .7f * d, x + .5f * d, y - 7.1f * d, paint);
            canvas.drawLine(x - 7.3f * d, y - .7f * d, x + .5f * d, y + 7.1f * d, paint);
        }
    }
}
