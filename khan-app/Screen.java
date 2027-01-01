package app.kapatch;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What screens.js or courses.js has to show, a list of rows as on the app's Explore page. Each kind of item is a case of add(). */
abstract class Screen extends ScrollView {
    static final int INK = 0xff21242c;
    private static final int GREEN = 0xff00880b, RED = 0xffd92916;
    private final Context c;
    private final JSONObject said;
    private boolean asked; // for the rest of the list

    /** The page's own function for what was pressed; value is JavaScript. */
    abstract void act(int id, String value);
    abstract View camera();

    Screen(Context c, JSONObject said) throws JSONException {
        super(c);
        this.c = c;
        this.said = said;
        setBackgroundColor(paper());
        setClickable(true);
        LinearLayout in = column(c);
        in.setPadding(0, 0, 0, Ui.dp(c, 24));
        addView(in);
        add(in, said.getJSONArray("items"), 16);
    }

    static int paper() { return Dark.isOn() ? Dark.SURFACE : Color.WHITE; }
    static int ink() { return Dark.isOn() ? Color.WHITE : INK; }
    static int muted() { return Dark.isOn() ? 0xb8ffffff : 0xff5f6167; }
    static int line() { return Dark.isOn() ? Dark.LINE : Ui.HAIRLINE; }
    static int blue() { return Dark.isOn() ? Dark.BLUE : Ui.BLUE; }

    static LinearLayout column(Context c) {
        LinearLayout column = new LinearLayout(c);
        column.setOrientation(LinearLayout.VERTICAL);
        return column;
    }

    private void add(LinearLayout to, JSONArray items, int left) throws JSONException {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            if (item.has("heading")) heading(to, item.getString("heading"));
            else if (item.has("text")) to.addView(words(item.getString("text"), 16, ink()), space(24));
            else if (item.has("note")) to.addView(words(item.getString("note"), 14, muted()), space(16));
            else if (item.has("error")) to.addView(error(item.getString("error")), space(24));
            else if (item.has("steps")) steps(to, item.getJSONArray("steps"));
            else if (item.has("buttons")) buttons(to, item.getJSONArray("buttons"));
            else if (item.has("legend")) legend(to, item.getJSONArray("legend"));
            else if (item.has("fold")) fold(to, item);
            else if (item.has("camera")) square(to, camera());
            else if (item.has("code")) square(to, new Code(item.getJSONArray("code")));
            else to.addView(new Row(item, left), new LinearLayout.LayoutParams(-1, -2));
        }
    }

    private LinearLayout.LayoutParams space(int top) {
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
        at.setMargins(Ui.dp(c, 16), Ui.dp(c, top), Ui.dp(c, 16), 0);
        return at;
    }

    private TextView words(String text, int sp, int color) {
        TextView words = Ui.text(c, text, sp, color, Typeface.NORMAL);
        words.setLineSpacing(Ui.dp(c, sp == 16 ? 4 : 2), 1);
        return words;
    }

    private void heading(LinearLayout to, String text) {
        TextView title = Ui.text(c, text, 24, ink(), Typeface.BOLD);
        title.setAccessibilityHeading(true);
        title.setPadding(0, 0, 0, Ui.dp(c, 8));
        to.addView(title, space(24));
        View line = new View(c);
        line.setBackgroundColor(line());
        to.addView(line, new LinearLayout.LayoutParams(-1, Ui.dp(c, 1)));
    }

    /** Khan Academy's banner: flat, with a stripe at the left and its warning sign. */
    private View error(String text) {
        TextView words = words(text, 14, ink());
        int side = Ui.dp(c, 16);
        words.setPadding(Ui.dp(c, 54), side, side, side);
        words.setBackground(new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override
            public void draw(Canvas canvas) {
                paint.setColor(Dark.isOn() ? 0xff2b1411 : 0xfffceeec);
                canvas.drawRect(getBounds(), paint);
                paint.setColor(RED);
                canvas.drawRect(0, 0, Ui.dp(c, 6), getBounds().height(), paint);
                float d = getResources().getDisplayMetrics().density, x = 27 * d, y = 25 * d; // the middle of the sign
                Path sign = new Path();
                sign.moveTo(x, y - 9 * d);
                sign.lineTo(x + 10 * d, y + 8 * d);
                sign.lineTo(x - 10 * d, y + 8 * d);
                sign.close();
                paint.setColor(muted());
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(2 * d);
                paint.setStrokeJoin(Paint.Join.ROUND);
                paint.setStrokeCap(Paint.Cap.ROUND);
                canvas.drawPath(sign, paint);
                canvas.drawLine(x, y - 2.5f * d, x, y + 1.5f * d, paint);
                canvas.drawPoint(x, y + 4.8f * d, paint);
                paint.setStyle(Paint.Style.FILL);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter filter) {}
            @Override public int getOpacity() { return PixelFormat.OPAQUE; }
        });
        words.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        return words;
    }

    private void steps(LinearLayout to, JSONArray steps) throws JSONException {
        for (int i = 0; i < steps.length(); i++) {
            LinearLayout step = new LinearLayout(c);
            step.addView(words(i + 1 + ".", 16, ink()), new LinearLayout.LayoutParams(Ui.dp(c, 28), -2));
            step.addView(words(steps.getString(i), 16, ink()), new LinearLayout.LayoutParams(0, -2, 1));
            to.addView(step, space(i == 0 ? 24 : 12));
        }
    }

    /** Beside each other if they fit. */
    private void buttons(LinearLayout to, JSONArray list) throws JSONException {
        LinearLayout row = new LinearLayout(c);
        int wide = Ui.dp(c, 32);
        for (int i = 0; i < list.length(); i++) {
            JSONObject about = list.getJSONObject(i);
            String text = about.getString("text");
            int id = about.getInt("do");
            TextView button = about.optBoolean("primary") ? Ui.primary(c, text) : Ui.button(c, text, blue(), about.optBoolean("plain") ? Color.TRANSPARENT : Ui.BORDER);
            button.setOnClickListener((v) -> act(id, ""));
            button.measure(0, 0);
            wide += button.getMeasuredWidth() + (i > 0 ? Ui.dp(c, 8) : 0);
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-2, Ui.dp(c, 40));
            if (i > 0) at.leftMargin = Ui.dp(c, 8);
            row.addView(button, at);
        }
        if (wide > getResources().getDisplayMetrics().widthPixels) {
            row.setOrientation(LinearLayout.VERTICAL);
            for (int i = 1; i < row.getChildCount(); i++) ((LinearLayout.LayoutParams) row.getChildAt(i).getLayoutParams()).setMargins(0, Ui.dp(c, 8), 0, 0);
        }
        to.addView(row, space(16));
    }

    private void legend(LinearLayout to, JSONArray keys) throws JSONException {
        for (int i = 0; i < keys.length(); i++) {
            String key = keys.getJSONArray(i).getString(0);
            LinearLayout line = new LinearLayout(c);
            line.setGravity(Gravity.CENTER_VERTICAL);
            View mark = new View(c);
            GradientDrawable shape = new GradientDrawable();
            shape.setColor(Question.color(key));
            shape.setCornerRadius(Ui.dp(c, 10));
            mark.setBackground(shape);
            boolean dot = Question.isDot(key);
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(Ui.dp(c, dot ? 10 : 14), Ui.dp(c, dot ? 10 : 6));
            at.setMargins(Ui.dp(c, dot ? 2 : 0), 0, Ui.dp(c, dot ? 14 : 12), 0);
            line.addView(mark, at);
            line.addView(words(keys.getJSONArray(i).getString(1), 16, ink()));
            to.addView(line, space(i == 0 ? 16 : 12));
        }
    }

    private void fold(LinearLayout to, JSONObject item) throws JSONException {
        LinearLayout in = column(c);
        add(in, item.getJSONArray("items"), 32);
        Row row = new Row(new JSONObject().put("title", item.getString("fold")), 16);
        row.folds = true;
        row.open = item.optBoolean("open");
        in.setVisibility(row.open ? VISIBLE : GONE);
        row.setPadding(row.getPaddingLeft(), row.getPaddingTop(), Ui.dp(c, 56), row.getPaddingBottom());
        row.setOnClickListener((v) -> { row.open = !row.open; in.setVisibility(row.open ? VISIBLE : GONE); row.say(); });
        row.say();
        to.addView(row, new LinearLayout.LayoutParams(-1, -2));
        to.addView(in);
    }

    private void square(LinearLayout to, View view) {
        int side = Math.min(getResources().getDisplayMetrics().widthPixels - Ui.dp(c, 32), Ui.dp(c, 320));
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(side, side);
        at.gravity = Gravity.CENTER_HORIZONTAL;
        at.topMargin = Ui.dp(c, 24);
        to.addView(view, at);
    }

    static LinearLayout badges(Context c, JSONArray list) throws JSONException {
        LinearLayout row = new LinearLayout(c);
        boolean dark = Dark.isOn();
        for (int i = 0; i < list.length(); i++) {
            if (list.length() > 3 && i > 0 && i < list.length() - 2) continue; // the first try and the last two
            String status = list.getJSONObject(i).getString("status");
            boolean right = status.equals("correct"), wrong = status.equals("incorrect");
            TextView badge = Ui.text(c, list.getJSONObject(i).getString("text"), 12, right ? dark ? 0xff6fcf76 : GREEN : wrong ? dark ? 0xffff8f83 : RED : muted(), Typeface.BOLD);
            GradientDrawable box = new GradientDrawable();
            box.setColor(right ? dark ? 0xff12301a : 0xffe6f4e7 : wrong ? dark ? 0xff3a1713 : 0xfffceeec : dark ? 0xff23262d : 0xffeef0f3);
            box.setCornerRadius(Ui.dp(c, 4));
            badge.setBackground(box);
            badge.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), Ui.dp(c, 8), Ui.dp(c, 4));
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-2, -2);
            if (i > 0) at.leftMargin = Ui.dp(c, 8);
            row.addView(badge, at);
        }
        return row;
    }

    @Override
    protected void onScrollChanged(int x, int y, int wasX, int wasY) {
        super.onScrollChanged(x, y, wasX, wasY);
        if (asked || !said.has("more") || getChildAt(0).getHeight() - y > 2 * getHeight()) return;
        asked = true;
        act(said.optInt("more"), "");
    }

    /** At least 65dp, with a line under it from where its words start, and what its item has at the right. */
    private final class Row extends LinearLayout {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        boolean folds, open;

        Row(JSONObject item, int left) throws JSONException {
            super(c);
            setWillNotDraw(false);
            setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(Ui.dp(c, 65));
            setPadding(Ui.dp(c, left), Ui.dp(c, 12), Ui.dp(c, 16), Ui.dp(c, 12));
            LinearLayout text = column(c);
            TextView title = words(item.getString("title"), 16, item.optBoolean("link") ? blue() : ink());
            text.addView(title);
            if (item.has("about")) {
                LinearLayout.LayoutParams under = new LinearLayout.LayoutParams(-1, -2);
                under.topMargin = Ui.dp(c, 4);
                text.addView(words(item.getString("about"), 14, muted()), under);
            }
            addView(text, new LinearLayout.LayoutParams(0, -2, 1));
            LinearLayout.LayoutParams right = new LinearLayout.LayoutParams(-2, -2);
            right.leftMargin = Ui.dp(c, 16);
            if (item.has("value")) addView(Ui.text(c, item.getString("value"), 16, ink(), Typeface.NORMAL), right);
            if (item.has("badges")) addView(Screen.badges(c, item.getJSONArray("badges")), right);
            int id = item.optInt("do");
            if (item.has("button")) {
                TextView button = Ui.button(c, item.getString("button"), blue(), Ui.BORDER);
                button.setOnClickListener((v) -> act(id, ""));
                right.height = Ui.dp(c, 40);
                addView(button, right);
                return;
            }
            if (id == 0) return;
            press(this);
            setFocusable(true);
            if (!item.has("check")) { setOnClickListener((v) -> act(id, "")); return; }
            Switch on = new Switch(c);
            on.setChecked(item.getBoolean("check"));
            on.setClickable(false);
            on.setFocusable(false);
            on.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            int[][] states = {{android.R.attr.state_checked}, {}};
            on.setTrackTintList(null);
            on.setTrackDrawable(new Groove(on.getTrackDrawable().getIntrinsicHeight()));
            on.setThumbTintList(new ColorStateList(states, new int[] {Ui.BLUE, Dark.isOn() ? 0xff939db0 : 0xffededee}));
            addView(on, right);
            setOnClickListener((v) -> { on.toggle(); act(id, String.valueOf(on.isChecked())); });
            setAccessibilityDelegate(new AccessibilityDelegate() {
                @Override
                public void onInitializeAccessibilityNodeInfo(View v, AccessibilityNodeInfo info) {
                    super.onInitializeAccessibilityNodeInfo(v, info);
                    info.setClassName("android.widget.Switch");
                    info.setCheckable(true);
                    info.setChecked(on.isChecked());
                }
            });
        }

        void say() {
            press(this);
            setFocusable(true);
            if (Build.VERSION.SDK_INT >= 30) setStateDescription(open ? "Expanded" : "Collapsed");
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float d = getResources().getDisplayMetrics().density;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(line());
            if (!open) canvas.drawRect(16 * d, getHeight() - d, getWidth(), getHeight(), paint);
            if (folds) chevron(canvas, paint, getWidth() - 23 * d, getHeight() / 2f, d, open ? 180 : 0);
        }
    }

    /** A switch's track as in the app's settings: Android's own would be paler. */
    private final class Groove extends Drawable {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int high;
        private boolean on;
        Groove(int high) { this.high = high; }
        @Override public int getIntrinsicHeight() { return high; }
        @Override public boolean isStateful() { return true; }
        @Override
        protected boolean onStateChange(int[] state) {
            boolean now = false;
            for (int one : state) now |= one == android.R.attr.state_checked;
            if (now == on) return false;
            on = now;
            invalidateSelf();
            return true;
        }
        @Override
        public void draw(Canvas canvas) {
            float d = getResources().getDisplayMetrics().density, y = getBounds().exactCenterY();
            paint.setColor(Dark.isOn() ? on ? 0xff134fbb : 0xff51617e : on ? 0xff6196f6 : 0xff909195);
            canvas.drawRoundRect(getBounds().left + 4 * d, y - 7 * d, getBounds().right - 4 * d, y + 7 * d, 7 * d, 7 * d, paint);
        }
        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(ColorFilter filter) {}
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }

    static void press(View view) { view.setBackground(new RippleDrawable(ColorStateList.valueOf(Dark.isOn() ? 0x33ffffff : 0x1f21242c), null, new ColorDrawable(-1))); }

    /** Points down, turned by as many degrees. */
    static void chevron(Canvas canvas, Paint paint, float x, float y, float d, float turned) {
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(2.25f * d);
        paint.setColor(Dark.isOn() ? Color.WHITE : 0xff909296);
        canvas.save();
        canvas.rotate(turned, x, y);
        canvas.drawLine(x - 7 * d, y - 3.5f * d, x + .7f * d, y + 4.2f * d, paint);
        canvas.drawLine(x - .7f * d, y + 4.2f * d, x + 7 * d, y - 3.5f * d, paint);
        canvas.restore();
    }

    /** Rows of 0 and 1, black on white in dark mode too, for a camera to read. */
    private final class Code extends View {
        private static final int EDGE = 4;
        private final Paint paint = new Paint();
        private final JSONArray rows;
        Code(JSONArray rows) { super(c); this.rows = rows; setContentDescription("Code to scan with the other phone"); }
        @Override
        protected void onDraw(Canvas canvas) {
            canvas.drawColor(Color.WHITE);
            paint.setColor(Color.BLACK);
            float size = (float) getWidth() / (rows.length() + 2 * EDGE);
            for (int y = 0; y < rows.length(); y++) {
                String row = rows.optString(y);
                for (int x = 0; x < row.length(); x++) {
                    if (row.charAt(x) == '1') canvas.drawRect((float) Math.floor((x + EDGE) * size), (float) Math.floor((y + EDGE) * size), (float) Math.floor((x + EDGE + 1) * size), (float) Math.floor((y + EDGE + 1) * size), paint);
                }
            }
        }
    }
}
